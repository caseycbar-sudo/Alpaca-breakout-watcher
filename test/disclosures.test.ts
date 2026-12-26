import { env as rawEnv } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as disclosures from "../src/disclosures";
import type { Env } from "../src/util";

const env = rawEnv as unknown as Env;
const CSV = [
  "filer_name,chamber,party,state,transaction_date,filing_date,disclosure_delay_days,is_late_filing,ticker,asset_name,security_type,transaction_type,amount_range,amount_min_usd,amount_max_usd,filing_url",
  'Ada House,house,D,OR,2026-11-01,2026-12-10,39,No,NVDA,NVIDIA,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/1.pdf',
  'Ada House,house,D,OR,2026-11-01,2026-12-10,39,No,NVDA,NVIDIA,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/1.pdf',
  'Bea Senate,senate,R,TX,2026-12-01,2026-12-09,8,No,QQQ,Invesco,stock,Sale (Full),"$1,001 - $15,000",1001,15000,https://efdsearch.senate.gov/search/view/ptr/1/',
  'No Ticker,house,D,CA,2026-12-01,2026-12-11,10,No,,Treasuries,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/x.pdf',
  'Bond Buyer,house,D,CA,2026-12-01,2026-12-12,11,No,BOND,A bond,Corporate Bond,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/y.pdf',
  'Odd Link,house,D,CA,2026-12-02,2026-12-08,6,No,MSFT,Microsoft,stock,Exchange,"$1,001 - $15,000",1001,15000,https://evil.example/not-a-filing',
  'Old Row,house,D,CA,2026-01-01,2026-01-20,19,No,AAPL,Apple,stock,Sale (partial),"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/z.pdf',
].join("\n");

afterEach(() => { vi.unstubAllGlobals(); });

describe("congressional disclosure rows", () => {
  it("keeps stock filings, drops duplicates, blank tickers, bonds and unofficial links", async () => {
    const rows = await disclosures.rowsFromCsv(CSV);
    expect(rows.map((r) => r.symbol)).toEqual(["NVDA", "QQQ", "MSFT", "AAPL"]);
    const nvda = rows[0];
    expect(nvda).toMatchObject({ who: "Ada House", chamber: "House", side: "buy", side_words: "buy", traded_on: "2026-11-01", filed_on: "2026-12-10" });
    expect(rows.find((r) => r.symbol === "QQQ")).toMatchObject({ chamber: "Senate", side: "sell" });
    expect(rows.find((r) => r.symbol === "MSFT")?.url).toBeNull();
    expect(rows.find((r) => r.symbol === "MSFT")?.side).toBe("exchange");
  });

  it("says the measured lag in the caveat and does not rank anyone", () => {
    expect(disclosures.CAVEAT).toMatch(/45 days/);
    expect(disclosures.CAVEAT).toMatch(/26 days/);
    expect(disclosures.CAVEAT).toMatch(/44/);
    expect(disclosures.CAVEAT).not.toMatch(/follow|ranking|smart money|leaderboard|top trader/i);
  });

  it("stores a successful copy and keeps the old rows when the next copy fails", async () => {
    await env.DB.prepare(`DELETE FROM disclosures`).run();
    await env.DB.prepare(`DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')`).run();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(CSV, { status: 200 })));
    const now = Date.parse("2026-12-13T12:00:00Z");
    const saved = await disclosures.poll(env, now);
    expect(saved.stored).toBe(4);
    let view = await disclosures.view(env);
    expect(view.state).toBe("filings");
    expect(view.items[0].symbol).toBe("NVDA");
    expect(view.caveat).toContain("26 days");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("no", { status: 503 })));
    const again = await disclosures.poll(env, now + 6 * 60 * 60 * 1000 + 1);
    expect(again.error).toMatch(/503/);
    view = await disclosures.view(env);
    expect(view.state).toBe("failed");
    expect(view.items).toHaveLength(4);
  });

  it("treats a header-only CSV as a valid empty feed but rejects a non-CSV body", async () => {
    const headerOnly = CSV.split("\n")[0];
    expect(await disclosures.rowsFromCsv(headerOnly)).toEqual([]);
    await expect(disclosures.rowsFromCsv("<!DOCTYPE html><html><body>Service unavailable</body></html>")).rejects.toThrow(/not the expected CSV/);
    await expect(disclosures.rowsFromCsv("")).rejects.toThrow(/not the expected CSV/);
    await expect(disclosures.rowsFromCsv("name,value\nfoo,bar")).rejects.toThrow(/not the expected CSV/);
  });

  it("keeps the stored rows when a 200 response is not the disclosure CSV", async () => {
    await env.DB.prepare(`DELETE FROM disclosures`).run();
    await env.DB.prepare(`DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')`).run();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(CSV, { status: 200 })));
    const now = Date.parse("2026-12-13T12:00:00Z");
    expect((await disclosures.poll(env, now)).stored).toBe(4);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html><body>Bad gateway</body></html>", { status: 200, headers: { "Content-Type": "text/html" } })));
    const bad = await disclosures.poll(env, now + 6 * 60 * 60 * 1000 + 1);
    expect(bad.error).toMatch(/not the expected CSV/);
    const view = await disclosures.view(env);
    expect(view.state).toBe("failed");
    expect(view.items).toHaveLength(4);
  });

  it("treats a header-only CSV as a valid empty feed when polling", async () => {
    await env.DB.prepare(`DELETE FROM disclosures`).run();
    await env.DB.prepare(`DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')`).run();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(CSV.split("\n")[0] + "\n", { status: 200 })));
    const saved = await disclosures.poll(env, Date.parse("2026-12-13T12:00:00Z"));
    expect(saved.error).toBeNull();
    expect(saved.stored).toBe(0);
    expect((await disclosures.view(env)).state).toBe("empty");
  });

  it("keeps the stored rows when a 200 response is blank or is missing columns", async () => {
    const now = Date.parse("2026-12-13T12:00:00Z");
    for (const body of ["", "   \n", "filer_name,chamber,ticker\nAda House,house,NVDA"]) {
      await env.DB.prepare(`DELETE FROM disclosures`).run();
      await env.DB.prepare(`DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')`).run();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(CSV, { status: 200 })));
      expect((await disclosures.poll(env, now)).stored).toBe(4);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status: 200 })));
      const bad = await disclosures.poll(env, now + 6 * 60 * 60 * 1000 + 1);
      expect(bad.error).toMatch(/not the expected CSV/);
      const view = await disclosures.view(env);
      expect(view.state).toBe("failed");
      expect(view.items).toHaveLength(4);
    }
  });

  it("accepts only real calendar dates written YYYY-MM-DD", () => {
    for (const ok of ["2026-11-05", "2024-02-29", "2026-12-31"]) expect(disclosures.isCalendarDate(ok)).toBe(true);
    for (const bad of ["2026-02-30", "2026-13-01", "2026-00-10", "2026-04-31", "2025-02-29", "11/05/2026", "2026-1-5", "", "2026-11-05T00:00:00Z"]) {
      expect(disclosures.isCalendarDate(bad)).toBe(false);
    }
  });

  it("keeps the stored rows when a stock row has an impossible date or a filing before its trade", async () => {
    const header = CSV.split("\n")[0];
    const row = (traded: string, filed: string) =>
      `Fay House,house,D,CA,${traded},${filed},0,No,AAPL,Apple,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/q.pdf`;
    const cases: [string, string, RegExp][] = [
      ["2026-02-30", "2026-03-05", /not a real calendar date/],
      ["2026-13-01", "2026-12-20", /not a real calendar date/],
      ["2026-11-05", "2025-02-29", /not a real calendar date/],
      ["11/05/2026", "2026-12-01", /not a real calendar date/],
      ["", "2026-12-01", /not a real calendar date/],
      ["2026-12-10", "2026-12-08", /filing dated before its trade/],
    ];
    const now = Date.parse("2026-12-13T12:00:00Z");
    for (const [traded, filed, reason] of cases) {
      await env.DB.prepare(`DELETE FROM disclosures`).run();
      await env.DB.prepare(`DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')`).run();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(CSV, { status: 200 })));
      expect((await disclosures.poll(env, now)).stored).toBe(4);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response([header, row(traded, filed)].join("\n"), { status: 200 })));
      const bad = await disclosures.poll(env, now + 6 * 60 * 60 * 1000 + 1);
      expect(bad.error).toMatch(reason);
      expect(bad.error).toMatch(/stored rows were kept/);
      const view = await disclosures.view(env);
      expect(view.state).toBe("failed");
      expect(view.items).toHaveLength(4);
    }
  });

  it("leaves out one bad date among many good rows, stores the rest and says so", async () => {
    const header = CSV.split("\n")[0];
    const row = (i: number, traded: string, filed: string) =>
      `Filer ${i},house,D,CA,${traded},${filed},0,No,AAPL,Apple,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/${i}.pdf`;
    const good = (n: number) => Array.from({ length: n }, (_, i) => row(i, "2026-11-01", "2026-12-01"));
    const typo = row(999, "2026-10-28", "2026-10-27");
    const now = Date.parse("2026-12-13T12:00:00Z");
    const clear = async () => {
      await env.DB.prepare("DELETE FROM disclosures").run();
      await env.DB.prepare("DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')").run();
    };
    // 1 in 100 is allowed.
    await clear();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response([header, typo, ...good(99)].join("\n"), { status: 200 })));
    expect(await disclosures.poll(env, now)).toMatchObject({ stored: 30, error: null });
    const view = await disclosures.view(env);
    expect(view).toMatchObject({ state: "filings", ok: true, left_out: 1 });
    expect(view.items.some((r) => r.who === "Filer 999")).toBe(false);
    // 1 in 99 is more than 1%, so the copy is not trusted.
    await expect(disclosures.readCsv([header, typo, ...good(98)].join("\n"))).rejects.toThrow(/1 of 99 stock rows .* filing dated before its trade/);
  });

  it("refuses a row with an extra column as well as a short one", async () => {
    const lines = CSV.split("\n");
    await expect(disclosures.rowsFromCsv([lines[0], lines[1] + ",extra"].join("\n"))).rejects.toThrow(/17 columns where 16 were expected/);
  });

  it("still accepts a filing made on the same day as the trade", async () => {
    const header = CSV.split("\n")[0];
    const same = 'Fay House,house,D,CA,2026-12-10,2026-12-10,0,No,AAPL,Apple,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/q.pdf';
    const rows = await disclosures.rowsFromCsv([header, same].join("\n"));
    expect(rows.map((r) => r.symbol)).toEqual(["AAPL"]);
  });

  it("keeps the stored rows when a nonempty row after the expected header is truncated", async () => {
    const header = CSV.split("\n")[0];
    const now = Date.parse("2026-12-13T12:00:00Z");
    for (const cut of ["Fay House,house", "Fay House,house,D,CA,2026-12-01,2026-12-05,4,No,AAPL"]) {
      await env.DB.prepare("DELETE FROM disclosures").run();
      await env.DB.prepare("DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')").run();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(CSV, { status: 200 })));
      expect((await disclosures.poll(env, now)).stored).toBe(4);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response([header, cut].join("\n"), { status: 200 })));
      const bad = await disclosures.poll(env, now + 6 * 60 * 60 * 1000 + 1);
      expect(bad.error).toMatch(/looks cut off or damaged/);
      expect(bad.error).toMatch(/stored rows were kept/);
      const view = await disclosures.view(env);
      expect(view.state).toBe("failed");
      expect(view.items).toHaveLength(4);
    }
  });

  it("keeps the stored rows when a quoted cell is never closed", async () => {
    const header = CSV.split("\n")[0];
    const unclosed = 'Fay House,house,D,CA,2026-12-01,2026-12-05,4,No,AAPL,"Apple Inc,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/q.pdf';
    const now = Date.parse("2026-12-13T12:00:00Z");
    await env.DB.prepare("DELETE FROM disclosures").run();
    await env.DB.prepare("DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')").run();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(CSV, { status: 200 })));
    expect((await disclosures.poll(env, now)).stored).toBe(4);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response([header, unclosed, CSV.split("\n")[3]].join("\n"), { status: 200 })));
    const bad = await disclosures.poll(env, now + 6 * 60 * 60 * 1000 + 1);
    expect(bad.error).toMatch(/quote that is not closed/);
    const view = await disclosures.view(env);
    expect(view.state).toBe("failed");
    expect(view.items).toHaveLength(4);
    // Malformed quoting is refused too: text after a closing quote, and a quote inside an unquoted cell.
    expect(() => disclosures.parseCsv('a,"b"c\n')).toThrow(/malformed/);
    expect(() => disclosures.parseCsv('a,b"c\n')).toThrow(/malformed/);
    // Well-formed quoting still parses: quoted commas, doubled quotes and a newline inside quotes.
    expect(disclosures.parseCsv('"a,b","say ""hi""","line1\nline2"\n')).toEqual([["a,b", 'say "hi"', "line1\nline2"]]);
  });

  it("counts a valid header-only CSV as a valid empty feed", async () => {
    await env.DB.prepare("DELETE FROM disclosures").run();
    await env.DB.prepare("DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')").run();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(CSV.split("\n")[0], { status: 200 })));
    const saved = await disclosures.poll(env, Date.parse("2026-12-13T12:00:00Z"));
    expect(saved.error).toBeNull();
    expect(saved.stored).toBe(0);
    const view = await disclosures.view(env);
    expect(view.ok).toBe(true);
    expect(view.state).toBe("empty");
  });

  it("counts legitimate complete non-stock rows as a valid empty feed", async () => {
    const lines = CSV.split("\n");
    const header = lines[0];
    const nonStock = [lines[4], lines[5]]; // blank ticker (Treasuries) and a corporate bond, both with every column
    expect(await disclosures.rowsFromCsv([header, ...nonStock].join("\n"))).toEqual([]);
    await env.DB.prepare("DELETE FROM disclosures").run();
    await env.DB.prepare("DELETE FROM settings WHERE key IN ('disclosures_last_run', 'disclosures_poll_lock')").run();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response([header, ...nonStock].join("\n"), { status: 200 })));
    const saved = await disclosures.poll(env, Date.parse("2026-12-13T12:00:00Z"));
    expect(saved.error).toBeNull();
    expect(saved.stored).toBe(0);
    const view = await disclosures.view(env);
    expect(view.ok).toBe(true);
    expect(view.state).toBe("empty");
  });

  it("does not fetch from the test copy", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const preview = { ...env, HUB_ENV: "preview" } as Env;
    expect(await disclosures.shouldPoll(preview, Date.now())).toBe(false);
    expect((await disclosures.view(preview)).state).toBe("unavailable");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
