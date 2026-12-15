// Master build (Dec 14): named alerts with repeat hits, market heat and regime,
// the stand-down window, the pre-trade gate and drawdown breaker, and the journal.
import { env as rawEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import * as market from "../src/market";
import * as gate from "../src/gate";
import * as journal from "../src/journal";
import * as radar from "../src/radar";
import type { Env } from "../src/util";

const base = rawEnv as unknown as Env & { RADAR_TOKEN?: string };
const armed = () => ({ ...base, DB: base.DB, RADAR_TOKEN: "t" }) as Env & { RADAR_TOKEN?: string };
const post = (body: unknown) => new Request("https://hub.example/api/radar", { method: "POST", headers: { authorization: "Bearer t" }, body: JSON.stringify(body) });

const ALERT = { symbol: "TSTA", alert: "squeeze_5", label: "Squeeze: up 5% in 5 minutes", detail: "5.5% in the last 5 minutes", price: 4.2, day_move_pct: 22.5, relative_volume: 6.1 };

describe("named alerts", () => {
  it("keeps only known alert ids and real tickers, once each", () => {
    const rows = market.cleanAlerts([
      ALERT, ALERT, { ...ALERT, alert: "buy_now" }, { ...ALERT, symbol: "<b>x" }, { ...ALERT, symbol: "TSTB", label: "" },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ symbol: "TSTA", alert: "squeeze_5" });
  });

  it("counts repeat hits across scans and groups by stock", async () => {
    const now = Date.parse("2026-12-15T15:00:00Z");
    await market.record(base, market.cleanAlerts([ALERT]), market.cleanMarketState(null), now);
    await market.record(base, market.cleanAlerts([ALERT, { ...ALERT, alert: "gap_7", label: "Gapped up 7%+" }]), market.cleanMarketState(null), now + 300_000);
    const v = await market.view(base, now + 400_000);
    const s = v.stocks.find((x: any) => x.symbol === "TSTA");
    expect(s.hits).toBe(3);
    expect(s.alerts.find((a: any) => a.alert === "squeeze_5").hits).toBe(2);
    expect(s.kinds).toBe(2);
    expect(s.fresh).toBe(true);
  });

  it("a scan posted with alerts and market state records them, and a bad state never breaks the scan", async () => {
    const scan = {
      generated_at: new Date().toISOString(), market: { phase: "regular session", is_open: true }, candidates: [],
      alerts: [{ ...ALERT, symbol: "TSTC" }],
      market_state: { heat: { score: 140, up_10: 9, top10_avg: 30, evaluated: 120 }, regime: { regime: "uptrend", detail: "SPY uptrend, QQQ uptrend" } },
    };
    await radar.receive(armed(), post(scan));
    const v = await market.view(base);
    expect(v.stocks.some((x: any) => x.symbol === "TSTC")).toBe(true);
    expect(v.today).toMatchObject({ heat: 100, regime: "uptrend", up_10: 9 });
    await expect(radar.receive(armed(), post({ ...scan, market_state: "nonsense", alerts: "nope" }))).resolves.toBeTruthy();
  });

  it("keeps the day's hottest reading and an unknown regime does not erase a known one", async () => {
    const day = Date.parse("2026-12-10T16:00:00Z");
    await market.record(base, [], market.cleanMarketState({ heat: { score: 70 }, regime: { regime: "choppy" } }), day);
    await market.record(base, [], market.cleanMarketState({ heat: { score: 30 }, regime: { regime: null } }), day + 60_000);
    const row = await base.DB.prepare("SELECT * FROM market_days WHERE day = '2026-12-10'").first<any>();
    expect(row).toMatchObject({ heat: 30, heat_max: 70, regime: "choppy" });
  });
});

const event = (at: string, title = "Consumer Price Index") => ({
  id: null, title, kind: "scheduled event", source: "BLS", url: "https://www.bls.gov/cpi/", event_at: at, first_seen_at: at, period: null,
});

describe("stand down around scheduled reports", () => {
  it("a report before the open means stand down until 10:30 ET", () => {
    const sd = market.standDown([event("2026-12-15T13:30:00Z")], Date.parse("2026-12-15T14:45:00Z")); // 9:45 ET
    expect(sd.active).toBe(true);
    expect(sd.until).toBe("10:30 a.m. ET");
  });
  it("after the window it is off, and a later report is announced ahead", () => {
    const events = [event("2026-12-15T13:30:00Z"), event("2026-12-15T19:00:00Z", "Fed decision")]; // 8:30 and 2:00 ET
    const sd = market.standDown(events, Date.parse("2026-12-15T16:00:00Z")); // 11:00 ET
    expect(sd.active).toBe(false);
    expect(sd.reason).toMatch(/Fed decision comes out at 2:00 p\.m\. ET/);
    expect(market.standDown(events, Date.parse("2026-12-15T19:30:00Z")).active).toBe(true);
  });
  it("another day's report does not count", () => {
    expect(market.standDown([event("2026-12-16T13:30:00Z")], Date.parse("2026-12-15T14:45:00Z")).active).toBe(false);
  });
});

const ctx = (over: Partial<gate.GateContext> = {}): gate.GateContext => ({
  max_per_trade: 40, daily_trigger: 20, slots_left: 3, day_change: -5, observed_at: Date.parse("2026-12-15T15:00:00Z"),
  stand_down: null, now: Date.parse("2026-12-15T16:00:00Z"), ...over,
});
const plan = { entry_price: 10, stop_price: 9, target_price: 12.5, size_dollars: 40 };

describe("pre-trade gate", () => {
  it("a sound plan passes, with the risk and reward spelled out", () => {
    const g = gate.planGate(plan, ctx());
    expect(g.blocked).toBe(false);
    expect(g.checks.find((c) => c.id === "reward")!.state).toBe("pass");
    expect(g.checks.find((c) => c.id === "stop")!.words).toMatch(/\$4\.00 at risk/);
  });
  it("the breaker blocks approval once the day's loss reaches the rule", () => {
    const g = gate.planGate(plan, ctx({ day_change: -20 }));
    expect(g.blocked).toBe(true);
    expect(g.checks.find((c) => c.id === "breaker")!.state).toBe("fail");
  });
  it("yesterday's snapshot is unknown, not a pass", () => {
    const g = gate.planGate(plan, ctx({ observed_at: Date.parse("2026-12-14T15:00:00Z"), day_change: 0 }));
    expect(g.checks.find((c) => c.id === "breaker")!.state).toBe("unknown");
    expect(g.blocked).toBe(false);
  });
  it("an open report window, a missing stop, oversize or no free slot blocks", () => {
    const sd = { active: true, until: "10:30 a.m. ET", reason: "CPI is out.", event: null };
    expect(gate.planGate(plan, ctx({ stand_down: sd })).blocked).toBe(true);
    expect(gate.planGate({ ...plan, stop_price: null }, ctx()).blocked).toBe(true);
    expect(gate.planGate({ ...plan, stop_price: 10.5 }, ctx()).blocked).toBe(true);
    expect(gate.planGate({ ...plan, size_dollars: 41 }, ctx()).blocked).toBe(true);
    expect(gate.planGate(plan, ctx({ slots_left: 0 })).blocked).toBe(true);
  });
  it("a thin reward and costs that eat the risk warn but do not block", () => {
    const g = gate.planGate({ entry_price: 10, stop_price: 9.9, target_price: 10.1, size_dollars: 40 }, ctx());
    expect(g.blocked).toBe(false);
    expect(g.checks.find((c) => c.id === "reward")!.state).toBe("warn");
    expect(g.checks.find((c) => c.id === "cost")!.state).toBe("warn");
  });
});

describe("journal", () => {
  it("uses the last snapshot of each day and never invents a flat day", async () => {
    const at = (iso: string) => Date.parse(iso);
    const ins = (observed: number, change: number | null) => base.DB.prepare(
      `INSERT INTO snapshots (author_id, author_name, source, observed_at, uploaded_at, completeness, total_value, day_change)
       VALUES ('grok','Grok','test',?1,?1,'complete',200,?2)`).bind(observed, change).run();
    const now = at("2026-12-15T21:00:00Z");
    await ins(at("2026-12-12T15:00:00Z"), -3);
    await ins(at("2026-12-12T20:30:00Z"), 4);
    await ins(at("2026-12-15T15:00:00Z"), null);
    const j = await journal.view(base, now);
    expect(j.days.find((d: any) => d.day === "2026-12-12").day_change).toBe(4);
    expect(j.days.find((d: any) => d.day === "2026-12-15").day_change).toBeNull();
    expect(j.stats.green_days).toBeGreaterThanOrEqual(1);
  });
});
