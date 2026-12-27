// Idea 3: display-only plan economics. No rules, gate or order changes.
import { COST_PER_SIDE, COST_WARN_SHARE } from "./gate";

export const GAP_SCENARIO_SHARE = 0.02; // illustrative 2% below planned stop; not a forecast
const positive = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;
const nonnegative = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
const safe = (x: number): number | null => Number.isFinite(x) ? x : null;
const instant = (x: unknown): number | null => {
  if (typeof x !== "string" || !/[Tt ].*(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(x)) return null;
  const at = Date.parse(x);
  return Number.isFinite(at) ? at : null;
};

interface CostPlan {
  record_kind?: string | null; order_state?: string | null; review_state?: string | null;
  symbol?: string | null; entry_price?: number | null; stop_price?: number | null;
  target_price?: number | null; size_dollars?: number | null;
}
interface CostRadar {
  generated_at?: string | null; arrived_via?: string | null;
  sources?: { market_data?: string | null } | null;
  candidates?: Array<{ symbol?: string | null; spread_pct?: number | null }> | null;
}

/** An illustration for an unfilled proposed long trade at its stated entry.
 *  Matches the existing gate's notional-based cost model, deliberately never
 *  interprets recorded order fees as a future estimate or adds spread twice.
 */
export function planCostEstimate(plan: CostPlan, radar: CostRadar | null, now: number) {
  if (plan.record_kind === "existing_holding" || plan.order_state !== "none" ||
      !["draft", "reviewed", "objected", "authorized"].includes(plan.review_state ?? "")) return null;
  const size = positive(plan.size_dollars) ? plan.size_dollars : null;
  const entry = positive(plan.entry_price) ? plan.entry_price : null;
  const stop = positive(plan.stop_price) && entry !== null && plan.stop_price < entry ? plan.stop_price : null;
  const target = positive(plan.target_price) && entry !== null && plan.target_price > entry ? plan.target_price : null;
  const assumedCost = size === null ? null : safe(size * COST_PER_SIDE * 2);
  const qty = size !== null && entry !== null ? safe(size / entry) : null;
  // The ratio form prevents intermediate multiplication overflow and matches the gate.
  const grossRisk = size !== null && entry !== null && stop !== null ? safe(size * ((entry - stop) / entry)) : null;
  const gapExit = stop === null ? null : safe(stop * (1-GAP_SCENARIO_SHARE));
  const gapRisk = size !== null && entry !== null && gapExit !== null ? safe(size * ((entry - gapExit) / entry)) : null;
  const reward = size !== null && entry !== null && target !== null ? safe(size * ((target - entry) / entry)) : null;
  const add = (a: number | null, b: number | null) => a === null || b === null ? null : safe(a+b);
  const pct = grossRisk !== null && grossRisk > 0 && assumedCost !== null ? safe(assumedCost/grossRisk*100) : null;

  // One scan-reported spread, not a live quote or proof of a fill. Never infer
  // an absent spread from standalone trade prices. Preview and nightly data
  // are not presented as an actual current spread.
  const at = instant(radar?.generated_at);
  const source = radar?.sources?.market_data;
  const rows = radar?.candidates?.filter(c => c.symbol === plan.symbol) ?? [];
  const validSpread = at !== null && Number.isFinite(now) && at <= now &&
    radar?.arrived_via === "posted by the watcher" && typeof source === "string" && source.trim() !== "" &&
    rows.length === 1 && nonnegative(rows[0].spread_pct);
  const observedSpread = validSpread ? {
    percent: rows[0].spread_pct as number, scan_at: radar!.generated_at!,
    source: source as string, age_seconds: Math.floor((now-at!)/1000),
  } : null;

  return {
    state: grossRisk !== null && grossRisk > 0 && assumedCost !== null ? "modeled" : "unknown",
    notional: size, hypothetical_shares: qty,
    gross_stop_risk: grossRisk, modeled_round_trip_cost: assumedCost,
    cost_per_side_percent: COST_PER_SIDE*100,
    cost_share_of_risk_percent: pct, cost_warn_percent: COST_WARN_SHARE*100,
    modeled_stop_loss: add(grossRisk, assumedCost),
    illustrative_gap_percent_below_stop: GAP_SCENARIO_SHARE*100,
    illustrative_gap_exit: gapExit, illustrative_gap_loss: add(gapRisk, assumedCost),
    modeled_target_net: reward !== null && assumedCost !== null ? safe(reward-assumedCost) : null,
    observed_scan_spread: observedSpread,
  };
}
