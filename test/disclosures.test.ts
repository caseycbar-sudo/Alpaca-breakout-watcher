import { env as rawEnv } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as disclosures from "../src/disclosures";
import type { Env } from "../src/util";

const env = rawEnv as unknown as Env;
const CSV = [
  "filer_name,chamber,party,state,transaction_date,filing_date,disclosure_delay_days,is_late_filing,ticker,asset_name,security_type,transaction_type,amount_range,amount_min_usd,amount_max_usd,filing_url",
  'Ada House,house,D,OR,2026-11-01,2026-12-10,39,No,NVDA,NVIDIA,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/1.pdf',
  'Ada House,house,D,OR,2026-11-01,2026-12-10,39,No,NVDA,NVIDIA,stock,Purchase,"$1,001 - $15,000",1001,15000,https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/1.pdf',
  "Bea Senate,senate,R,TX,2026-12-01,2026-12-09,8,No,QQQ,Invesco,stock,Sale (Full),$1,001 - $15,000,1001,15000,https://efdsearch.senate.gov/search/view/ptr/1/",
  "No Ticker,house,D,CA,2026-12-01,2026-12-11,10,No,,Treasuries,stock,Purchase,$1,001 - $15,000,1001,15000,https://disclosures-clerk.house.gov/x.pdf",
  "Bond Buyer,house,D,CA,2026-12-01,2026-12-12,11,No,BOND,A bond,Corporate Bond,Purchase,$1,001 - $15,000,1001,15000,https://disclosures-clerk.house.gov/y.pdf",
  "Odd Link,house,D,CA,2026-12-02,2026-12-08,6,No,MSFT,Microsoft,stock,Exchange,$1,001 - $15,000,1001,15000,https://evil.example/not-a-filing",
  "Old Row,house,D,CA,2026-01-01,2026-01-20,19,No,AAPL,Apple,stock,Sale (partial),$1,001 - $15,000,1001,15000,https://disclosures-clerk.house.gov/z.pdf",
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

  it("does not fetch from the test copy", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const preview = { ...env, HUB_ENV: "preview" } as Env;
    expect(await disclosures.shouldPoll(preview, Date.now())).toBe(false);
    expect((await disclosures.view(preview)).state).toBe("unavailable");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
