// Job #40: account-risk display policy, not an order gate. The board's exact
// status is shared by the owner page and MCP; no status means permission to trade.
export const DECISION_FRESH_MINUTES = 5;
const FRESH_MS = DECISION_FRESH_MINUTES * 60_000;
const etDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const timestamp = (n: unknown): n is number => finite(n) && n > 0 && n <= 8.64e15;
export const sameRiskDay = (a: unknown, b: unknown): boolean => timestamp(a) && timestamp(b) && etDay.format(a) === etDay.format(b);
export const observedInRiskDay = (observation: unknown, at: number): observation is number =>
  timestamp(observation) && observation <= at && sameRiskDay(observation, at);
const etTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});
export function formatRiskTime(ms: unknown): string {
  if (!timestamp(ms)) return 'an unknown time';
  const parts = etTime.formatToParts(ms);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return `${get('weekday')} ${get('month')} ${get('day')}, ${get('year')}, ${get('hour')}:${get('minute')} ${get('dayPeriod')} ET`;
}
const zoned = (v: unknown): number | null => {
  if (typeof v !== 'string' || !/[Tt ].*(?:[Zz]|[+-]\d{2}:?\d{2})$/.test(v)) return null;
  const ms = Date.parse(v);
  return timestamp(ms) ? ms : null;
};

// Only a stored *posted* watcher clock explicitly saying closed can quiet a
// warning. A missing feed, a future scan, an expired next-open, or a stale clock
// without a next-open is not closure. No wall-clock holiday guesses or network
// requests. All preview fixtures remain synthetic.
export function reportedClosed(raw: string | null, at: number): boolean {
  if (!raw) return false;
  try {
    const { radar } = JSON.parse(raw);
    const seen = zoned(radar?.generated_at);
    if (seen === null || seen > at || radar.market?.is_open !== false) return false;
    const next = zoned(radar.market.next_open);
    if (next !== null) return next > at && next > seen;
    if (radar.market.next_open !== null && radar.market.next_open !== undefined && radar.market.next_open !== "") return false;
    return at - seen <= FRESH_MS;
  } catch { return false; }
}

export type RiskSnapshot = {
  observed_at: number;
  completeness: string;
  cash: number | null;
  buying_power: number | null;
  day_change: number | null;
  positions: unknown[] | null;
  open_orders: unknown[] | null;
};
export type EarlierBreach = { observed_at: number; day_change: number; source: string; author_name: string; same_connection: boolean };
export type RiskStatus = {
  state: 'daily_limit_reached' | 'stop' | 'refresh_required' | 'risk_unverified' | 'warnings_reported' | 'no_exception_reported';
  label: string;
  detail: string;
  emphasis: 'quiet' | 'attention';
  observed_at: number | null;
  decision_fresh_minutes: number;
  historical: boolean;
};

export function accountRisk(snap: RiskSnapshot | null, at: number, dailyLimit: number, exceptions: { level: 'stop' | 'warn'; text: string }[], closed: boolean, pending: boolean, earlier: EarlierBreach | null = null): RiskStatus {
  const observed = timestamp(snap?.observed_at) ? snap.observed_at : null;
  const currentDay = observedInRiskDay(observed, at);
  const fresh = observed !== null && currentDay && at - observed <= FRESH_MS;
  const format = formatRiskTime;
  const validLimit = finite(dailyLimit) && dailyLimit > 0;
  const verifiedFacts = !!snap && snap.completeness === 'complete' && finite(snap.cash) && finite(snap.buying_power) && Array.isArray(snap.positions) && Array.isArray(snap.open_orders);
  const quiet = closed && !pending && verifiedFacts && snap!.positions!.length === 0 && snap!.open_orders!.length === 0 && !exceptions.some(e => e.level === 'stop');
  const result = (state: RiskStatus['state'], label: string, detail: string, emphasis: RiskStatus['emphasis'] = 'attention', historical = false, when = observed): RiskStatus => ({
    state, label, detail, emphasis, observed_at: when, decision_fresh_minutes: DECISION_FRESH_MINUTES, historical,
  });
  const noPermission = 'Not a live account check or permission to trade.';
  const quietContext = quiet ? ' Last report showed no holdings or open orders; the watcher reported the market closed.' : '';
  if (snap && validLimit && finite(snap.day_change) && snap.day_change <= -dailyLimit && currentDay) {
    return result('daily_limit_reached', 'Daily limit reached', fresh
      ? `Reported down $${Math.abs(snap.day_change).toFixed(2)} at ${format(observed)}, reaching the $${dailyLimit} daily limit. ${noPermission}`
      : `Last reported breach today: down $${Math.abs(snap.day_change).toFixed(2)} at ${format(observed)} against the $${dailyLimit} limit. Historical reading; refresh required to verify current risk. ${noPermission}`, 'attention', !fresh);
  }
  if (earlier && observedInRiskDay(earlier.observed_at, at)) return result('daily_limit_reached', 'Daily limit reached',
    `Earlier report from ${earlier.author_name} (${earlier.source}) was down $${Math.abs(earlier.day_change).toFixed(2)} at ${format(earlier.observed_at)} against the $${dailyLimit} limit. ${earlier.same_connection ? (!currentDay ? 'The latest observation cannot establish today’s risk; it does not undo the earlier breach.' : finite(snap?.day_change) ? 'The latest report did not reach the limit; it does not undo the earlier breach.' : 'The latest report omitted daily change.') : 'The account match is unverified.'} Historical reading; refresh required to verify current risk. ${noPermission}`, 'attention', true, earlier.observed_at);
  // A daily limit applies only to its Eastern calendar date. A previous
  // date's breach is evidence for that date, never today's active stop.
  // A future/invalid observation cannot establish a breach today either.
  if (snap && validLimit && finite(snap.day_change) && snap.day_change <= -dailyLimit && !currentDay) {
    const otherStop = exceptions.find(e => e.level === 'stop');
    const past = observed !== null && observed <= at;
    const detail = past
      ? `Previous date's report: down $${Math.abs(snap.day_change).toFixed(2)} at ${format(observed)} against the $${dailyLimit} limit. That was a historical breach, not today's daily limit. Refresh required to verify current risk.`
      : `Reported down $${Math.abs(snap.day_change).toFixed(2)} at ${format(observed)} but the observation time is unknown or in the future. Today's daily limit status cannot be verified.`;
    // Keep independent stop warnings visible; never turn a prior-date breach
    // back into an active stop merely because its historical warning exists.
    return result('refresh_required', 'Refresh required', `${detail}${otherStop ? ` Other stop warning: ${otherStop.text}` : ''} ${noPermission}`, 'attention', past);
  }
  const stop = exceptions.find(e => e.level === 'stop');
  if (stop) return result('stop', 'Stop and look', `${stop.text} ${noPermission}`);
  if (!snap) return result('risk_unverified', 'Risk unverified', `No account snapshot has been reported. ${noPermission}`);
  if (!fresh) return result('refresh_required', 'Refresh required',
    `Account observation at ${format(observed)} is outside the ${DECISION_FRESH_MINUTES}-minute decision window, on another Eastern market date, or has an invalid/future time. ${noPermission}${quietContext}`, quiet ? 'quiet' : 'attention');
  const missing = [!finite(snap.day_change) && 'daily change', !validLimit && 'daily trigger', snap.completeness !== 'complete' && 'snapshot completeness', !finite(snap.cash) && 'cash', !finite(snap.buying_power) && 'buying power', !Array.isArray(snap.positions) && 'positions', !Array.isArray(snap.open_orders) && 'open orders'].filter(Boolean);
  if (missing.length) return result('risk_unverified', 'Risk unverified', `Not verified: ${missing.join(', ')}. ${noPermission}${quietContext}`, quiet ? 'quiet' : 'attention');
  if (exceptions.length) return result('warnings_reported', 'Risk warning reported', `${exceptions[0].text} ${noPermission}`);
  return result('no_exception_reported', 'No risk exception reported', `At ${format(observed)}. ${noPermission}`, 'quiet');
}
