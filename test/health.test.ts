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
function world(o: { runs?: any[] | number; log?: string | number; price?: Response | "down" } = {}) {
  const calls: { url: string; init: any }[] = [];
  const fetcher = (async (url: string, init: any = {}) => {
    calls.push({ url, init });
    if (url.includes("data.alpaca.markets")) {
      if (o.price === "down") throw new Error("offline");
      return o.price ?? json({ trades: { SPY: { p: 700 } } });
    }
    if (url.includes("/workflows/scan.yml/runs")) return typeof o.runs === "number" ? json({}, o.runs) : json({ workflow_runs: o.runs ?? good });
    if (url.endsWith("/jobs")) return json({ jobs: [{ id: 9, conclusion: "failure" }] });
    if (url.endsWith("/logs")) return typeof o.log === "number" ? json({}, o.log) : new Response(null, { status: 302, headers: { location: "https://files.example/log" } });
    if (url === "https://files.example/log") return new Response(String(o.log ?? "something else broke"));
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
    const other = await health.checkScanner(on, undefined, world({ runs, log: "401 Client Error: x for url: https://api.nasdaq.com/y" }).fetcher);
    expect(other.code).toBe("failed");
    const unread = await health.checkScanner(on, undefined, world({ runs, log: 403 }).fetcher);
    expect(unread).toMatchObject({ state: "problem", code: "failed_unread" });
  });

  it("ignores pull request tests and canceled runs", async () => {
    const runs = [run(9, "failure", "2026-12-28T13:59:00Z", "pull_request"), run(8, "cancelled", "2026-12-28T13:58:00Z"), ...good];
    expect((await health.checkScanner(on, undefined, world({ runs }).fetcher)).state).toBe("ok");
    expect((await health.checkScanner(on, undefined, world({ runs: runs.slice(0, 2) }).fetcher)).state).toBe("unknown");
  });

  it("notices when the hub itself could not start a scan", async () => {
    await setSetting(base, "scan_runner_last", JSON.stringify({ at: NOW, ok: false, status: 401 }));
    expect(await health.checkScanner(on, undefined, world().fetcher)).toMatchObject({ state: "problem", code: "not_started" });
  });

  it("never turns 'could not look' into ok or into a problem", async () => {
    const h = await health.check(on, NOW, world({ runs: 500, price: "down" }).fetcher);
    expect(h.checks.map((c) => c.state)).toEqual(["unknown", "unknown"]);
    for (const price of [json({}, 500), json({ trades: {} }), json({ trades: { SPY: { p: 0 } } }), new Response("<html>")])
      expect((await health.checkChartKey(on, world({ price }).fetcher)).state).toBe("unknown");
    expect((await health.checkScanner({ ...on, GITHUB_RUN_TOKEN: undefined }, undefined, world().fetcher)).state).toBe("unknown");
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
      if (url.includes("files.example")) expect(sent).toBe("{}");
    }
    const row = await base.DB.prepare(`SELECT value FROM settings WHERE key = 'health_latest'`).first();
    expect((row as any).value).not.toMatch(/secret-looking|gh-secret|id-secret|key-secret/);
  });

  it("does nothing live in a preview copy", async () => {
    const w = world();
    const h = await health.check({ ...on, HUB_ENV: "preview" }, NOW, w.fetcher);
    expect(h.checks.every((c) => c.state === "unknown")).toBe(true);
    expect(w.calls).toEqual([]);
  });
});
