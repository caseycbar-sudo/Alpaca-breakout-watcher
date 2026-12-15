// Pre-trade gate and drawdown breaker (master build, Dec 14).
//
// From TraderMonty's claude-trading-skills (a "pre-trade discipline gate" and a
// "drawdown circuit breaker"), Ross Cameron's 2:1 profit-to-loss rule, Lil Fish's
// cost-versus-stop finding and Trader Drysdale's stand-down window. Every plan shows
// these checks. Two of them block approval outright: the day's loss has reached the
// daily stop, and a scheduled report window is open. The rest warn.
//
// The gate only ever says no or "be careful". It never suggests a trade.
import { easternDay } from "./market";
import type { StandDown } from "./market";

export const COST_PER_SIDE = 0.002; // the lab's modeled cost, 0.20% each side
export const COST_WARN_SHARE = 0.03; // Lil Fish: costs above 3% of the stop's risk eat the edge

export type CheckState = "pass" | "warn" | "fail" | "unknown";
export interface Check { id: string; label: string; state: CheckState; words: string; blocks: boolean }

export interface GatePlan {
  entry_price: number | null; stop_price: number | null; target_price: number | null; size_dollars: number | null;
  record_kind?: string | null;
}
export interface GateContext {
  max_per_trade: number; daily_trigger: number; slots_left: number | null;
  day_change: number | null; observed_at: number | null; stand_down: StandDown | null; now: number;
}

const money = (n: number) => `$${n.toFixed(2)}`;

export function planGate(plan: GatePlan, ctx: GateContext): { checks: Check[]; blocked: boolean; summary: string } {
  const checks: Check[] = [];
  const entry = plan.entry_price, stop = plan.stop_price, target = plan.target_price, size = plan.size_dollars;

  // 1. Drawdown breaker: only today's snapshot counts.
  const today = easternDay(ctx.now);
  const fresh = ctx.observed_at !== null && easternDay(ctx.observed_at) === today;
  if (!fresh || ctx.day_change === null) {
    checks.push({ id: "breaker", label: "Daily loss limit", state: "unknown", blocks: false,
      words: `No account snapshot from today, so the day's loss is unknown. Ask an AI to report one before approving. The limit is ${money(ctx.daily_trigger)}.` });
  } else if (ctx.day_change <= -ctx.daily_trigger) {
    checks.push({ id: "breaker", label: "Daily loss limit", state: "fail", blocks: true,
      words: `Down ${money(Math.abs(ctx.day_change))} today, which reaches the ${money(ctx.daily_trigger)} limit. The breaker is on: no new approvals today.` });
  } else {
    checks.push({ id: "breaker", label: "Daily loss limit", state: "pass", blocks: false,
      words: `${ctx.day_change >= 0 ? "Up" : "Down"} ${money(Math.abs(ctx.day_change))} today. The breaker trips at -${money(ctx.daily_trigger)}.` });
  }

  // 2. Stand-down window around a scheduled report.
  if (ctx.stand_down?.active) {
    checks.push({ id: "stand_down", label: "Report window", state: "fail", blocks: true, words: ctx.stand_down.reason });
  } else {
    checks.push({ id: "stand_down", label: "Report window", state: "pass", blocks: false, words: ctx.stand_down?.reason ?? "No scheduled report window is open." });
  }

  // 3. Size within the rule.
  if (size === null) checks.push({ id: "size", label: "Size", state: "unknown", blocks: false, words: "No size is set." });
  else if (size > ctx.max_per_trade + 1e-9) checks.push({ id: "size", label: "Size", state: "fail", blocks: true, words: `${money(size)} is over the ${money(ctx.max_per_trade)} limit.` });
  else checks.push({ id: "size", label: "Size", state: "pass", blocks: false, words: `${money(size)} of ${money(ctx.max_per_trade)} allowed.` });

  // 4. A stop below the entry.
  let risk: number | null = null;
  if (entry === null || stop === null) {
    checks.push({ id: "stop", label: "Stop", state: "fail", blocks: true, words: "A plan needs an entry and a stop before it can be approved." });
  } else if (stop >= entry) {
    checks.push({ id: "stop", label: "Stop", state: "fail", blocks: true, words: `The stop (${money(stop)}) is not below the entry (${money(entry)}).` });
  } else {
    risk = size !== null ? size * (entry - stop) / entry : null;
    checks.push({ id: "stop", label: "Stop", state: "pass", blocks: false,
      words: `Stop ${((entry - stop) / entry * 100).toFixed(1)}% below entry${risk !== null ? `, about ${money(risk)} at risk` : ""}.` });
  }

  // 5. Reward at least twice the risk (Ross Cameron's 2:1).
  if (entry === null || stop === null || target === null || stop >= entry) {
    checks.push({ id: "reward", label: "Reward vs risk", state: "unknown", blocks: false, words: "Needs entry, stop and target to compare." });
  } else {
    const ratio = (target - entry) / (entry - stop);
    checks.push({ id: "reward", label: "Reward vs risk", state: ratio >= 2 ? "pass" : "warn", blocks: false,
      words: `The target is ${ratio.toFixed(1)}x the risk.${ratio < 2 ? " Under 2x, a 50% hit rate loses money after costs." : ""}` });
  }

  // 6. Costs against the stop (Lil Fish).
  if (risk !== null && size !== null && risk > 0) {
    const cost = size * COST_PER_SIDE * 2;
    const share = cost / risk;
    checks.push({ id: "cost", label: "Costs vs risk", state: share > COST_WARN_SHARE ? "warn" : "pass", blocks: false,
      words: `Modeled costs about ${money(cost)} are ${(share * 100).toFixed(0)}% of the ${money(risk)} at risk.${share > COST_WARN_SHARE ? " Above 3%, costs eat most small edges; a wider stop or skipping helps." : ""}` });
  }

  // 7. A free position slot.
  if (ctx.slots_left === null) checks.push({ id: "slots", label: "Position slots", state: "unknown", blocks: false, words: "Positions were not reported, so free slots are unknown." });
  else checks.push({ id: "slots", label: "Position slots", state: ctx.slots_left > 0 ? "pass" : "fail", blocks: ctx.slots_left <= 0,
    words: ctx.slots_left > 0 ? `${ctx.slots_left} free.` : "No free position slots." });

  const blocked = checks.some((c) => c.blocks);
  const warnings = checks.filter((c) => c.state === "warn" || c.state === "unknown").length;
  const summary = blocked
    ? `Blocked: ${checks.filter((c) => c.blocks).map((c) => c.label.toLowerCase()).join(", ")}.`
    : warnings ? `${warnings} to check before approving.` : "All checks pass.";
  return { checks, blocked, summary };
}
