// Daily journal and post-mortems (master build, Dec 14).
//
// DaviddTech's daily account report and TraderMonty's trade journal plus
// post-mortem, built only from what the hub already holds: the account snapshots
// AIs report, and plans that reached an outcome. Nothing is estimated. A day with
// no snapshot is shown as not reported, never as flat.
import type { Env } from "./util";
import { easternDay } from "./market";

export async function view(env: Env, now = Date.now()) {
  const since = now - 45 * 86_400_000;
  const [snaps, plans] = await Promise.all([
    env.DB.prepare(
      `SELECT observed_at, total_value, day_change, author_name, completeness FROM snapshots
       WHERE observed_at >= ?1 ORDER BY observed_at ASC`,
    ).bind(since).all(),
    env.DB.prepare(
      `SELECT id, symbol, updated_at, entry_price, stop_price, target_price, size_dollars, fill_price, exit_price,
              result_dollars, expected_vs_happened, lesson, order_state, review_state
       FROM plans WHERE result_dollars IS NOT NULL OR order_state = 'closed' OR lesson IS NOT NULL
       ORDER BY updated_at DESC LIMIT 40`,
    ).all(),
  ]);
  // The last snapshot of each Eastern day is that day's close as far as we know.
  const byDay = new Map<string, any>();
  for (const s of (snaps.results ?? []) as any[]) {
    byDay.set(easternDay(s.observed_at), { day: easternDay(s.observed_at), total_value: s.total_value, day_change: s.day_change,
      observed_at: s.observed_at, reported_by: s.author_name, completeness: s.completeness });
  }
  const days = [...byDay.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, 30);
  const counted = days.filter((d) => typeof d.day_change === "number");
  const green = counted.filter((d) => d.day_change > 0).length;
  const red = counted.filter((d) => d.day_change < 0).length;
  const trades = ((plans.results ?? []) as any[]).map((p) => ({
    id: p.id, symbol: p.symbol, closed_at: p.updated_at, size: p.size_dollars, entry: p.fill_price ?? p.entry_price,
    exit: p.exit_price, result: p.result_dollars, expected_vs_happened: p.expected_vs_happened, lesson: p.lesson,
    needs_post_mortem: p.result_dollars !== null && !p.lesson,
  }));
  const results = trades.filter((t) => typeof t.result === "number");
  const wins = results.filter((t) => t.result > 0);
  const losses = results.filter((t) => t.result < 0);
  const sum = (xs: any[]) => xs.reduce((a, t) => a + t.result, 0);
  return {
    days,
    stats: {
      days_reported: counted.length, green_days: green, red_days: red,
      net_days: counted.length ? Math.round(counted.reduce((a, d) => a + d.day_change, 0) * 100) / 100 : null,
      trades: results.length, wins: wins.length, losses: losses.length,
      net_trades: results.length ? Math.round(sum(results) * 100) / 100 : null,
      avg_win: wins.length ? Math.round(sum(wins) / wins.length * 100) / 100 : null,
      avg_loss: losses.length ? Math.round(sum(losses) / losses.length * 100) / 100 : null,
      waiting_post_mortem: trades.filter((t) => t.needs_post_mortem).length,
    },
    trades,
    today: easternDay(now),
  };
}
