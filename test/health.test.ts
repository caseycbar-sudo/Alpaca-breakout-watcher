import { env as rawEnv } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import * as health from "../src/health";
import { setSetting } from "../src/db";

const base = rawEnv as any;
const on = { ...base, GITHUB_RUN_TOKEN: "gh-secret", ALPACA_KEY_ID: "id-secret", ALPACA_SECRET_KEY: "key-secret" };
const NOW = Date.parse("2026-12-28T14:00:00Z");
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
const run = (id: number, conclusion: string, at: string, event = "schedule") =>
  ({ id, conclusion, event, created_at: at, updated_at: at, html_url: `https://github.com/caseycbar-sudo/driftline-watcher/actions/runs/${id}` });
const good = [run(1, "success", "2026-12-28T13:55:00Z")];
const REFUSED = "x\nrequests.exceptions.HTTPError: 401 Client Error: Unauthorized for url: https://paper-api.alpaca.markets/v2/clock\n";

/** A pretend GitHub and Alpaca. Records every request so the tests can check where keys went. */
const LOG = "https://productionresultssa5.blob.core.windows.net/log";
function world(o: { runs?: any[] | number; log?: string | number | Response; price?: Response | "down"; hop?: Response } = {}) {
  const calls: { url: string; init: any }[] = [];
  const fetcher = (async (url: string, init: any = {}) => {
    calls.push({ url, init });
    if (url.includes("data.alpaca.markets")) {
      if (o.price === "down") throw new Error("offline");
      return o.price ?? json({ trades: { SPY: { p: 700 } } });
    }
    if (url.includes("/workflows/scan.yml/runs")) return typeof o.runs === "number" ? json({}, o.runs) : json({ workflow_runs: o.runs ?? good });
    if (url.endsWith("/jobs")) return json({ jobs: [{ id: 9, conclusion: "failure" }] });
    if (url.endsWith("/logs")) return o.hop ?? (typeof o.log === "number" ? json({}, o.log) : new Response(null, { status: 302, headers: { location: LOG } }));
    if (url === "https://productionresultssa5.blob.core.windows.net/log") return o.log instanceof Response ? o.log : new Response(String(o.log ?? "something else broke"));
    throw new Error(`unexpected ${url}`);
  }) as any;
  return { fetcher, calls };
}
const by = (h: health.Health, id: string) => h.checks.find((c) => c.id === id)!;
const said = async () => (await base.DB.prepare(`SELECT body FROM messages WHERE author_id = 'hub' ORDER BY id`).all()).results.map((r: any) => r.body);

beforeEach(async () => {
  await base.DB.prepare(`DELETE FROM settings WHERE key LIKE 'health_%' OR key = 'scan_runner_last'`).run();
  await base.DB.prepare(`DELETE FROM messages`).run();
});

describe("is everything working", () => {
  it("is ok only after real answers", async () => {
    const h = await health.check(on, NOW, world().fetcher);
    expect(h.checks.map((c) => [c.id, c.state])).toEqual([["scanner", "ok"], ["chart_key", "ok"]]);
    expect(await said()).toEqual([]); // nothing to announce the first time all is well
  });

  it("names a refused scanner key, when it began and where to fix it", async () => {
    const w = world({ log: REFUSED, runs: [run(5, "failure", "2026-12-28T13:50:00Z"), run(4, "failure", "2026-12-28T13:45:00Z"), run(3, "success", "2026-12-28T13:40:00Z")] });
    const c = by(await health.check(on, NOW, w.fetcher), "scanner");
    expect(c).toMatchObject({ state: "problem", code: "key_refused", since: "2026-12-28T13:45:00Z", link: expect.stringContaining("/settings/secrets/actions") });
  });

  it("does not blame the key for other failures, and does not guess when the log can't be read", async () => {
    const runs = [run(5, "failure", "2026-12-28T13:50:00Z")];
    expect(by(await health.check(on, NOW, world({ runs }).fetcher), "scanner").code).toBe("failed");
    // Another site's 401 is not Alpaca refusing the key.
    const other = await health.checkScanner(on, NOW, undefined, world({ runs, log: "401 Client Error: x for url: https://api.nasdaq.com/y" }).fetcher);
    expect(other.code).toBe("failed");
    const unread = await health.checkScanner(on, NOW, undefined, world({ runs, log: 403 }).fetcher);
    expect(unread).toMatchObject({ state: "problem", code: "failed_unread" });
  });

  it("ignores pull request tests and canceled runs", async () => {
    const runs = [run(9, "failure", "2026-12-28T13:59:00Z", "pull_request"), run(8, "cancelled", "2026-12-28T13:58:00Z"), ...good];
    expect((await health.checkScanner(on, NOW, undefined, world({ runs }).fetcher)).state).toBe("ok");
    expect((await health.checkScanner(on, NOW, undefined, world({ runs: runs.slice(0, 2) }).fetcher)).state).toBe("unknown");
  });

  it("notices when the hub itself could not start a scan", async () => {
    await setSetting(base, "scan_runner_last", JSON.stringify({ at: NOW, ok: false, status: 401 }));
    expect(await health.checkScanner(on, NOW, undefined, world().fetcher)).toMatchObject({ state: "problem", code: "not_started" });
  });

  it("never turns 'could not look' into ok or into a problem", async () => {
    const h = await health.check(on, NOW, world({ runs: 500, price: "down" }).fetcher);
    expect(h.checks.map((c) => c.state)).toEqual(["unknown", "unknown"]);
    for (const price of [json({}, 500), json({ trades: {} }), json({ trades: { SPY: { p: 0 } } }), new Response("<html>")])
      expect((await health.checkChartKey(on, world({ price }).fetcher)).state).toBe("unknown");
    expect((await health.checkScanner({ ...on, GITHUB_RUN_TOKEN: undefined }, NOW, undefined, world().fetcher)).state).toBe("unknown");
    expect(await said()).toEqual([]);
  });

  it("tells a missing price key from a refused one", async () => {
    expect((await health.checkChartKey({ ...on, ALPACA_SECRET_KEY: undefined }, world().fetcher)).code).toBe("key_missing");
    for (const s of [401, 403]) expect((await health.checkChartKey(on, world({ price: json({}, s) }).fetcher)).code).toBe("key_refused");
  });

  it("says it once when it breaks and once when it works again", async () => {
    const step = 6 * 60_000, bad = { price: () => json({}, 401) };
    const at = (n: number, o: any) => health.check(on, NOW + n * step, world(o).fetcher);
    await at(0, {});
    const first = by(await at(1, { price: bad.price() }), "chart_key");
    const second = by(await at(2, { price: bad.price() }), "chart_key");
    expect(second.since).toBe(first.since); // the time it began does not move
    expect(await said()).toHaveLength(1);
    await at(3, { price: "down" }); // not being able to look is not "fixed"
    expect(await said()).toHaveLength(1);
    await at(4, {});
    await at(5, {});
    const all = await said();
    expect(all).toHaveLength(2);
    expect(all[0]).toMatch(/stopped working.*price key/);
    expect(all[1]).toMatch(/working again/);
  });

  it("two checks at the same moment still speak once", async () => {
    const w = () => world({ price: json({}, 401) }).fetcher;
    await Promise.all([health.check(on, NOW, w()), health.check(on, NOW, w())]);
    expect(await said()).toHaveLength(1);
  });

  it("asks at most once every five minutes", async () => {
    const w = world();
    await health.check(on, NOW, w.fetcher);
    const n = w.calls.length;
    await health.check(on, NOW + 4 * 60_000, w.fetcher);
    expect(w.calls.length).toBe(n);
    await health.check(on, NOW + 6 * 60_000, w.fetcher);
    expect(w.calls.length).toBeGreaterThan(n);
  });

  it("sends each key only to its own service, only reads, and stores no key or log", async () => {
    const w = world({ log: REFUSED + "secret-looking log line", runs: [run(5, "failure", "2026-12-28T13:50:00Z")] });
    await health.check(on, NOW, w.fetcher);
    for (const { url, init } of w.calls) {
      const sent = JSON.stringify(init.headers ?? {});
      expect(init.method ?? "GET").toBe("GET");
      if (sent.includes("gh-secret")) expect(url.startsWith("https://api.github.com/")).toBe(true);
      if (sent.includes("id-secret") || sent.includes("key-secret")) expect(url.startsWith("https://data.alpaca.markets/")).toBe(true);
      if (url.includes("blob.core")) expect(sent).toBe("{}");
    }
    const row = await base.DB.prepare(`SELECT value FROM settings WHERE key = 'health_latest'`).first();
    expect((row as any).value).not.toMatch(/secret-looking|gh-secret|id-secret|key-secret/);
  });

  it("never lets a key follow a redirect", async () => {
    const away = () => new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } });
    const failed = [run(5, "failure", "2026-12-28T13:50:00Z")];
    // A server that answers every keyed request with a redirect somewhere else.
    const seen: any[] = [];
    const h = await health.check(on, NOW, (async (url: string, init: any) => { seen.push([url, init.redirect]); return away(); }) as any);
    expect(h.checks.map((c) => c.state)).toEqual(["unknown", "unknown"]);
    expect(seen).toHaveLength(2);
    expect(seen.every(([, mode]) => mode === "manual")).toBe(true);
    // The log address is followed only to GitHub's own storage, over https, and once.
    for (const location of ["https://evil.example/log", "http://productionresultssa5.blob.core.windows.net/log", "https://productionresultssa5.blob.core.windows.net.evil.example/x",
      "https://evil.blob.core.windows.net/x", "https://productionresultssa5.blob.core.windows.net:8443/x", "/relative", ""]) {
      const w = world({ runs: failed, hop: new Response(null, { status: 302, headers: { location } }) });
      expect((await health.checkScanner(on, NOW, undefined, w.fetcher)).code).toBe("failed_unread");
      expect(w.calls.every((c) => c.url.startsWith("https://api.github.com/")), location).toBe(true);
    }
    const second = world({ runs: failed, log: away() });
    expect((await health.checkScanner(on, NOW, undefined, second.fetcher)).code).toBe("failed_unread");
    expect(second.calls.every((c) => c.init.redirect === "manual")).toBe(true);
    expect(second.calls.some((c) => c.url.includes("evil"))).toBe(false);
  });

  it("stops reading a log that is too long, whatever its headers say", async () => {
    let sent = 0;
    const endless = new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(500_000)); } });
    const w = world({ runs: [run(5, "failure", "2026-12-28T13:50:00Z")], log: new Response(endless, { headers: { "content-length": "10" } }) });
    expect((await health.checkScanner(on, NOW, undefined, w.fetcher)).code).toBe("failed_unread");
    expect(sent).toBeLessThan(10);
  });

  it("does not count a run with a broken or future time", async () => {
    const odd = [{ ...run(9, "success", "2026-12-28T13:59:00Z"), updated_at: "2026-12-28T14:00:01Z" }, { ...run(8, "success", "2026-12-28T13:58:00Z"), id: "8" },
      { ...run(7, "success", "x") }, { ...run(6, "success", "2026-12-28T13:57:00Z"), updated_at: "2026-12-28T13:00:00Z" }];
    expect((await health.checkScanner(on, NOW, undefined, world({ runs: odd }).fetcher)).state).toBe("unknown");
    expect(await health.checkScanner(on, NOW, undefined, world().fetcher)).toMatchObject({ state: "ok", at: "2026-12-28T13:55:00Z" });
  });

  it("tries the message again if it could not be written", async () => {
    await base.DB.prepare(`CREATE TRIGGER no_mail BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'full'); END`).run();
    const bad = () => world({ price: json({}, 401) }).fetcher;
    try {
      expect(by(await health.check(on, NOW, bad()), "chart_key").code).toBe("key_refused"); // the page still gets its answer
    } finally { await base.DB.prepare(`DROP TRIGGER no_mail`).run(); }
    expect(await said()).toEqual([]);
    await health.check(on, NOW + 6 * 60_000, bad());
    expect(await said()).toHaveLength(1);
    await health.check(on, NOW + 12 * 60_000, bad());
    expect(await said()).toHaveLength(1);
  });

  it("a slow older check never overwrites or speaks over a newer one", async () => {
    let release!: () => void;
    const gate = new Promise<void>((ok) => { release = ok; });
    const broken = world({ price: json({}, 401) });
    const slow = health.check(on, NOW, (async (u: string, i: any) => { await gate; return broken.fetcher(u, i); }) as any);
    await health.check(on, NOW + 1000, world().fetcher);
    release();
    const late = await slow;
    expect(late.checks.every((c) => c.state === "ok")).toBe(true); // it hands back the newer answer
    expect((await health.stored(base))!.checked_at).toBe(new Date(NOW + 1000).toISOString());
    expect(await said()).toEqual([]);
  });

  it("two checks with the same time and different answers: only the saved one speaks", async () => {
    const step = 6 * 60_000;
    for (const [n, first, second] of [[1, 401, 200], [3, 200, 401]] as const) {
      const price = (s: number) => world({ price: s === 200 ? undefined : json({}, s) }).fetcher;
      const [a, b] = await Promise.all([health.check(on, NOW + n * step, price(first)), health.check(on, NOW + n * step, price(second))]);
      const kept = by((await health.stored(base))!, "chart_key").state;
      expect([by(a, "chart_key").state, by(b, "chart_key").state]).toEqual([kept, kept]);
      const last = (await base.DB.prepare(`SELECT value FROM settings WHERE key = 'health_said_chart_key'`).first() as any).value;
      expect(last).toBe(kept === "ok" ? "ok" : "key_refused");
    }
    // One message at most per real change, and the newest one matches what is saved.
    const all = await said();
    const kept = by((await health.stored(base))!, "chart_key").state;
    if (all.length) expect(/working again/.test(all[all.length - 1])).toBe(kept === "ok");
    for (let i = 1; i < all.length; i++) expect(/working again/.test(all[i])).not.toBe(/working again/.test(all[i - 1]));
  });

  it("a same-time check that lost says nothing, whichever way it disagrees", async () => {
    const saved = (s: "ok" | "problem") => JSON.stringify({ checked_at: new Date(NOW).toISOString(), checks: [
      { id: "chart_key", state: s, code: s === "ok" ? "" : "key_refused", text: "", since: null, fix: "", link: "" }] });
    for (const [winner, saidBefore, loser] of [["problem", "key_refused", undefined], ["ok", "ok", json({}, 401)]] as const) {
      await base.DB.prepare(`DELETE FROM messages`).run();
      // The loser reads before the winner saves, then finishes with the same timestamp.
      await base.DB.prepare(`DELETE FROM settings WHERE key = 'health_latest'`).run();
      const w = world({ price: loser });
      const late = await health.check(on, NOW, (async (u: string, i: any) => {
        await setSetting(base, "health_latest", saved(winner));
        await setSetting(base, "health_said_chart_key", saidBefore);
        return w.fetcher(u, i);
      }) as any);
      expect(by(late, "chart_key").state).toBe(winner);
      expect(await said()).toEqual([]);
      expect((await base.DB.prepare(`SELECT value FROM settings WHERE key = 'health_said_chart_key'`).first() as any).value).toBe(saidBefore);
    }
  });

  it("recovers from an unreadable saved result", async () => {
    await setSetting(base, "health_latest", "{broken");
    await health.check(on, NOW, world().fetcher);
    expect((await health.stored(base))!.checks).toHaveLength(2);
  });

  it("does nothing live in a preview copy", async () => {
    const w = world();
    const h = await health.check({ ...on, HUB_ENV: "preview" }, NOW, w.fetcher);
    expect(h.checks.every((c) => c.state === "unknown")).toBe(true);
    expect(w.calls).toEqual([]);
  });
});
