// Market strip and named alerts (master build, Dec 14).
//
// The watcher now posts, with every scan:
//   - named alerts: many simple scans (a squeeze, a gap, a new high), each its own
//     observation. The hub counts how many scans each stock has hit each alert in
//     today, because a stock that keeps hitting is moving harder (Ross Cameron and
//     the Treyding Stocks "fire" idea).
//   - market heat (0-100) and regime (uptrend, downtrend, choppy).
// The hub also works out a "stand down" window around scheduled economic reports
// from the calendar it already holds (Trader Drysdale's engage, wait or stand down).
//
// Everything here describes; nothing here suggests a trade.
import type { Env } from "./util";
import type { CalendarEvent } from "./calendar";

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const ALERT_IDS = ["squeeze_5", "squeeze_10", "ross_pillars", "hod_volume", "high_50d", "gap_7", "first_pullback", "fvg_retest"] as const;
const MAX_ALERTS = 60;

export interface AlertRow {
  symbol: string; alert: string; label: string; detail: string | null;
  price: number | null; day_move_pct: number | null; relative_volume: number | null;
}
export interface MarketState {
  heat: { score: number | null; up_10: number | null; top10_avg: number | null; evaluated: number | null } | null;
  regime: { regime: "uptrend" | "downtrend" | "choppy" | null; detail: string | null } | null;
}

export function cleanAlerts(raw: unknown): AlertRow[] {
  const rows = Array.isArray(raw) ? raw.slice(0, MAX_ALERTS) : [];
  const seen = new Set<string>();
  const out: AlertRow[] = [];
  for (const item of rows) {
    const r = obj(item);
    const symbol = str(r.symbol, 12);
    const alert = str(r.alert, 40);
    const label = str(r.label, 80);
    if (!symbol || !/^[A-Z][A-Z0-9.]{0,9}$/.test(symbol) || !alert || !(ALERT_IDS as readonly string[]).includes(alert) || !label) continue;
    const key = `${symbol}|${alert}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      symbol, alert, label, detail: str(r.detail, 160),
      price: num(r.price), day_move_pct: num(r.day_move_pct), relative_volume: num(r.relative_volume),
    });
  }
  return out;
}

export function cleanMarketState(raw: unknown): MarketState {
  const m = obj(raw);
  const h = m.heat === null || m.heat === undefined ? null : obj(m.heat);
  const g = m.regime === null || m.regime === undefined ? null : obj(m.regime);
  const score = h ? num(h.score) : null;
  const regime = g ? str(g.regime, 20) : null;
  return {
    heat: h ? {
      score: score === null ? null : Math.max(0, Math.min(100, Math.round(score))),
      up_10: num(h.up_10), top10_avg: num(h.top10_avg), evaluated: num(h.evaluated),
    } : null,
    regime: g ? {
      regime: regime === "uptrend" || regime === "downtrend" || regime === "choppy" ? regime : null,
      detail: str(g.detail, 200),
    } : null,
  };
}

/** Eastern trading date for a moment, YYYY-MM-DD. */
export function easternDay(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
}

/** Minutes since Eastern midnight for a moment. */
function easternMinutes(ms: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get("hour") * 60 + get("minute");
}

/** Record one received scan: bump repeat hits and the day's heat and regime. Best effort. */
export async function record(env: Env, alerts: AlertRow[], state: MarketState, receivedAt = Date.now()): Promise<void> {
  const day = easternDay(receivedAt);
  const stmts = alerts.map((a) => env.DB.prepare(
    `INSERT INTO alert_hits (day, symbol, alert, label, detail, hits, first_at, last_at, last_price, day_move_pct, relative_volume)
     VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6, ?7, ?8, ?9)
     ON CONFLICT(day, symbol, alert) DO UPDATE SET hits = hits + 1, last_at = ?6, label = ?4, detail = ?5,
       last_price = ?7, day_move_pct = ?8, relative_volume = ?9`,
  ).bind(day, a.symbol, a.alert, a.label, a.detail, receivedAt, a.price, a.day_move_pct, a.relative_volume));
  const heat = state.heat;
  if (heat || state.regime) {
    stmts.push(env.DB.prepare(
      `INSERT INTO market_days (day, heat, heat_max, up_10, top10_avg, evaluated, regime, regime_detail, updated_at)
       VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT(day) DO UPDATE SET heat = ?2,
         heat_max = CASE WHEN ?2 IS NULL THEN heat_max WHEN heat_max IS NULL OR ?2 > heat_max THEN ?2 ELSE heat_max END,
         up_10 = ?3, top10_avg = ?4, evaluated = ?5,
         regime = COALESCE(?6, regime), regime_detail = COALESCE(?7, regime_detail), updated_at = ?8`,
    ).bind(day, heat?.score ?? null, heat?.up_10 ?? null, heat?.top10_avg ?? null, heat?.evaluated ?? null,
      state.regime?.regime ?? null, state.regime?.detail ?? null, receivedAt));
  }
  if (stmts.length) await env.DB.batch(stmts);
}

export interface StandDown { active: boolean; until: string | null; reason: string; event: { title: string; at: string; url: string } | null }

/**
 * Engage, wait or stand down (Trader Drysdale). A scheduled report before the open
 * makes the first hour two-sided, so stand down until 10:30 ET. A report during the
 * session: stand down from 15 minutes before to 60 minutes after. Only reports today.
 */
export function standDown(events: CalendarEvent[], now = Date.now()): StandDown {
  const today = easternDay(now);
  const nowMin = easternMinutes(now);
  const windows = events
    .filter((e) => easternDay(Date.parse(e.event_at)) === today)
    .map((e) => {
      const at = Date.parse(e.event_at);
      const atMin = easternMinutes(at);
      const fromMin = atMin < 9 * 60 + 30 ? 0 : atMin - 15;
      const untilMin = atMin < 9 * 60 + 30 ? 10 * 60 + 30 : atMin + 60;
      return { e, fromMin, untilMin };
    })
    .sort((a, b) => a.untilMin - b.untilMin);
  const live = windows.find((w) => nowMin >= w.fromMin && nowMin < w.untilMin);
  const next = windows.find((w) => nowMin < w.fromMin);
  const clock = (m: number) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "a.m." : "p.m."} ET`;
  if (live) {
    return {
      active: true, until: clock(live.untilMin),
      reason: `${live.e.title} is out today. Moves around a scheduled report whip both ways, so stand down until ${clock(live.untilMin)}.`,
      event: { title: live.e.title, at: live.e.event_at, url: live.e.url },
    };
  }
  if (next) {
    return {
      active: false, until: null,
      reason: `${next.e.title} comes out at ${clock(easternMinutes(Date.parse(next.e.event_at)))}. Stand down from ${clock(next.fromMin)} to ${clock(next.untilMin)}.`,
      event: { title: next.e.title, at: next.e.event_at, url: next.e.url },
    };
  }
  return { active: false, until: null, reason: windows.length ? "Today's scheduled reports are behind us." : "No scheduled report today.", event: null };
}

/** What Home shows: today's alerts grouped by stock, and heat and regime with history. */
export async function view(env: Env, now = Date.now()) {
  const day = easternDay(now);
  const [hits, days] = await Promise.all([
    env.DB.prepare(`SELECT * FROM alert_hits WHERE day = ?1 ORDER BY last_at DESC LIMIT 200`).bind(day).all(),
    env.DB.prepare(`SELECT * FROM market_days ORDER BY day DESC LIMIT 20`).all(),
  ]);
  const bySymbol = new Map<string, any>();
  for (const r of (hits.results ?? []) as any[]) {
    const s = bySymbol.get(r.symbol) ?? { symbol: r.symbol, hits: 0, last_at: 0, last_price: null, day_move_pct: null, relative_volume: null, alerts: [] as any[] };
    s.hits += r.hits;
    if (r.last_at > s.last_at) { s.last_at = r.last_at; s.last_price = r.last_price; s.day_move_pct = r.day_move_pct; s.relative_volume = r.relative_volume; }
    s.alerts.push({ alert: r.alert, label: r.label, detail: r.detail, hits: r.hits, first_at: r.first_at, last_at: r.last_at });
    bySymbol.set(r.symbol, s);
  }
  const stocks = [...bySymbol.values()]
    .map((s) => ({ ...s, kinds: s.alerts.length, fresh: now - s.last_at < 15 * 60_000 }))
    .sort((a, b) => Number(b.fresh) - Number(a.fresh) || b.kinds - a.kinds || b.hits - a.hits || b.last_at - a.last_at)
    .slice(0, 30);
  const history = ((days.results ?? []) as any[]).reverse();
  const todayRow = history.find((d) => d.day === day) ?? null;
  return { day, stocks, today: todayRow, history };
}
