import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { forOwner, openingBellMs, sessionOpenByClock, orderSymbols } from "../src/ticks";

const at = (iso: string) => Date.parse(iso);
const keyed = () => ({ ...env, ALPACA_KEY_ID: "k", ALPACA_SECRET_KEY: "s" }) as any;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

function fakeAlpaca(open: boolean | "fail", calls: string[]) {
  return (async (u: string) => {
    calls.push(u);
    if (u.includes("/v2/clock")) return open === "fail" ? json({}, 500) : json({ is_open: open, next_open: "2026-12-04T14:30:00Z" });
    if (u.includes("snapshots")) return json({ SPY: { latestTrade: { p: 700, t: "2026-12-03T14:59:50Z" }, latestQuote: { bp: 699, ap: 701, t: "2026-12-03T14:59:55Z" }, dailyBar: { v: 10 }, prevDailyBar: { c: 690, v: 20 } } });
    return json({ bars: {} });
  }) as any;
}

describe("15-second market data", () => {
  it("is switched off, and says so, without a key", async () => {
    const r: any = await forOwner({ ...env, ALPACA_KEY_ID: undefined, ALPACA_SECRET_KEY: undefined } as any, at("2026-12-03T15:00:00Z"));
    expect(r.state).toBe("no_key");
    expect(r.label).toBe("15-second market data");
  });
  it("makes no price request while the market is closed (holiday or early close included)", async () => {
    const calls: string[] = [];
    const r: any = await forOwner(keyed(), at("2026-11-26T15:00:00Z"), fakeAlpaca(false, calls)); // Thanksgiving, a weekday
    expect(r.state).toBe("closed");
    expect(calls.some((u) => u.includes("snapshots") || u.includes("bars"))).toBe(false);
  });
  it("fails closed when the market clock cannot be read", async () => {
    const calls: string[] = [];
    const r: any = await forOwner(keyed(), at("2026-12-03T15:00:00Z"), fakeAlpaca("fail", calls));
    expect(r.state).toBe("closed");
    expect(r.tiles).toEqual([]);
    expect(calls.some((u) => u.includes("snapshots"))).toBe(false);
  });
  it("two requests inside 15 seconds cause one upstream price fetch", async () => {
    const calls: string[] = [];
    const f = fakeAlpaca(true, calls);
    await forOwner(keyed(), at("2026-12-03T15:30:00Z"), f);
    const second: any = await forOwner(keyed(), at("2026-12-03T15:30:10Z"), f);
    expect(calls.filter((u) => u.includes("snapshots")).length).toBe(1);
    expect(second.cached).toBe(true);
  });
  it("shows no prices rather than old ones when Alpaca refuses", async () => {
    const r: any = await forOwner(keyed(), at("2026-12-03T16:00:00Z"), (async (u: string) =>
      u.includes("/v2/clock") ? json({ is_open: true }) : json({}, 403)) as any);
    expect(r.state).toBe("error");
    expect(r.tiles).toEqual([]);
  });
  it("keeps holdings on screen when the radar has more than 20 names", () => {
    const radar = Array.from({ length: 25 }, (_, i) => `R${String.fromCharCode(65 + (i % 26))}${i}`);
    const out = orderSymbols(["NVDA", "ORCL"], radar, ["SPY"]);
    expect(out.length).toBe(20);
    expect(out.slice(0, 2).map((o) => o.symbol)).toEqual(["NVDA", "ORCL"]);
    expect(out[0].why).toEqual(["held"]);
  });
  it("finds 9:30 Eastern across daylight saving", () => {
    expect(new Date(openingBellMs(at("2026-12-03T18:00:00Z"))).toISOString()).toBe("2026-12-03T14:30:00.000Z");
    expect(new Date(openingBellMs(at("2026-07-01T18:00:00Z"))).toISOString()).toBe("2026-07-01T13:30:00.000Z");
    expect(sessionOpenByClock(at("2026-12-05T15:00:00Z"))).toBe(false);
  });
});

describe("caches end at the close", () => {
  it("two simultaneous misses share one upstream fetch", async () => {
    const calls: string[] = [];
    const f = fakeAlpaca(true, calls);
    await Promise.all([forOwner(keyed(), at("2026-12-03T17:00:00Z"), f), forOwner(keyed(), at("2026-12-03T17:00:00Z"), f)]);
    expect(calls.filter((u) => u.includes("snapshots")).length).toBe(1);
  });
  it("a cached open clock is not trusted past the reported close", async () => {
    const calls: string[] = [];
    let open = true;
    const f = (async (u: string) => {
      calls.push(u);
      if (u.includes("/v2/clock")) return json({ is_open: open, next_open: "2026-12-04T14:30:00Z", next_close: "2026-12-03T21:00:00Z" });
      if (u.includes("snapshots")) return json({});
      return json({ bars: {} });
    }) as any;
    await forOwner(keyed(), at("2026-12-03T20:59:50Z"), f);
    open = false;
    const r: any = await forOwner(keyed(), at("2026-12-03T21:00:05Z"), f);
    expect(r.state).toBe("closed");
  });
});

describe("bounded owner-only chart history", () => {
  it("filters malformed / unfinished bars and separates Eastern dates", async () => {
    const { completedChartBars } = await import("../src/ticks");
    const rows = completedChartBars([
      {t:"2026-12-22T20:55:00Z",c:100},
      {t:"2026-12-23T14:40:00Z",c:102},
      {t:"2026-12-23T14:35:00Z",c:101},
      {t:"2026-12-23T14:40:00Z",c:103},
      {t:"2026-12-23T14:45:00Z",c:105},
      {t:"2026-12-23T14:50:00Z",c:110},
      {t:"2026-12-23T14:38:00Z",c:0},
      {t:"not a date",c:10}
    ],at("2026-12-22T00:00:00Z"),at("2026-12-23T14:50:00Z"));
    expect(rows.map(r=>r.c)).toEqual([101,103,105]);
  });
  it("rejects invalid symbols and missing credentials without provider requests", async () => {
    const {chartForOwner} = await import("../src/ticks");
    const calls: string[]=[];
    const f=async(u:any)=>{calls.push(String(u));return json({bars:{}})};
    expect((await chartForOwner(keyed(),"SPY&symbols=QQQ",Date.now(),f as any)).state).toBe("invalid_symbol");
    expect((await chartForOwner({...env,ALPACA_KEY_ID:undefined,ALPACA_SECRET_KEY:undefined} as any,"SPY",Date.now(),f as any)).state).toBe("no_key");
    expect(calls).toEqual([]);
  });
  it("bounds the actual request, shares it, and reports real bar close timestamps", async () => {
    const {chartForOwner} = await import("../src/ticks");
    const calls:string[]=[];
    const t=at("2026-12-27T17:00:00Z");
    const f=async(u:any)=>{calls.push(String(u));return json({bars:{SPY:[{t:"2026-12-24T17:55:00Z",c:700}]}})};
    const [first,second]=await Promise.all([chartForOwner(keyed(),"SPY",t,f as any),chartForOwner(keyed(),"SPY",t,f as any)]);
    expect(first.state).toBe("ok");
    expect(first.observed_at).toBe("2026-12-24T18:00:00.000Z");
    expect(second.bars).toEqual(first.bars);
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0]).searchParams.get("feed")).toBe("iex");
    expect(new URL(calls[0]).searchParams.get("timeframe")).toBe("5Min");
    expect((await chartForOwner(keyed(),"SPY",t+1000,f as any)).cached).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
