import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { forOwner, openingBellMs, sessionOpenByClock } from "../src/ticks";

const at = (iso: string) => Date.parse(iso);

describe("15-second market data", () => {
  it("is switched off, and says so, without a key", async () => {
    const r: any = await forOwner({ ...env, ALPACA_KEY_ID: undefined, ALPACA_SECRET_KEY: undefined } as any, at("2026-12-03T15:00:00Z"));
    expect(r.state).toBe("no_key");
    expect(r.label).toBe("15-second market data");
    expect(r.tiles).toEqual([]);
  });
  it("shows no prices rather than old ones when Alpaca refuses", async () => {
    const r: any = await forOwner({ ...env, ALPACA_KEY_ID: "k", ALPACA_SECRET_KEY: "s" } as any, at("2026-12-03T15:00:00Z"), (async () => new Response("{}", { status: 403 })) as any);
    expect(r.state).toBe("error");
    expect(r.tiles).toEqual([]);
  });
  it("keeps trade and quote times apart and marks an old trade stale in session", async () => {
    const now = at("2026-12-03T15:00:00Z");
    const fetcher = (async (u: string) => u.includes("snapshots")
      ? new Response(JSON.stringify({ SPY: { latestTrade: { p: 700, t: "2026-12-03T14:40:00Z" }, latestQuote: { bp: 699, ap: 701, t: "2026-12-03T14:10:00Z" }, dailyBar: { v: 10 }, prevDailyBar: { c: 690, v: 20 } } }))
      : new Response(JSON.stringify({ bars: {} }))) as any;
    const r: any = await forOwner({ ...env, ALPACA_KEY_ID: "k", ALPACA_SECRET_KEY: "s" } as any, now, fetcher);
    const spy = r.tiles.find((t: any) => t.symbol === "SPY");
    expect(spy.trade_at).toBe("2026-12-03T14:40:00Z");
    expect(spy.quote_at).toBe("2026-12-03T14:10:00Z");
    expect(spy.stale).toBe(true);
    expect(spy.side).toBe(null);
  });
  it("finds 9:30 Eastern across daylight saving", () => {
    expect(new Date(openingBellMs(at("2026-12-03T18:00:00Z"))).toISOString()).toBe("2026-12-03T14:30:00.000Z");
    expect(new Date(openingBellMs(at("2026-07-01T18:00:00Z"))).toISOString()).toBe("2026-07-01T13:30:00.000Z");
    expect(sessionOpenByClock(at("2026-12-05T15:00:00Z"))).toBe(false);
  });
});
