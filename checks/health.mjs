// The "Is everything working?" line, run from the real page code.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const functions = source.slice(source.indexOf('  function newsRow('), source.indexOf('  function messageHtml('));
const escape = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const count = (n, s, p) => `${n} ${n === 1 ? s : p}`;
const panel = (S, HEALTH, HEALTH_OPEN = null) => new Function('S', 'HEALTH', 'HEALTH_OPEN', 'esc', 'count', `${functions}; return healthPanel();`)(S, HEALTH, HEALTH_OPEN, escape, count);
const look = html => ({ state: html.match(/data-health="(\w+)"/)[1], rows: [...html.matchAll(/data-check="(\w+)"/g)].map(m => m[1]).join(' '), open: /<details[^>]* open>/.test(html) });

const OPEN = Date.parse('2026-12-28T15:00:00Z'); // Monday 10:00 ET
const SAT = Date.parse('2026-12-26T18:00:00Z');
const health = (over = {}, at = Date.now()) => ({ checked_at: new Date(OPEN + at - Date.now()).toISOString(), server_time: OPEN, arrived: Date.now(), checks: [
  { id: 'scanner', state: 'ok', text: 'The last scanner run passed.', at: new Date(OPEN - 180000).toISOString(), ...over.scanner }, { id: 'chart_key', state: 'ok', text: 'Alpaca accepted the key.', ...over.chart }] });
const account = (age, over = {}, risk = {}, now = OPEN) => ({ snapshot: { stale: false, completeness: 'complete', observed_at: now - age * 60000, age_words: `${age} minutes`, reported_by: 'Grok', ...over },
  risk_status: { state: age <= 5 ? 'no_exception_reported' : 'refresh_required', emphasis: 'quiet', decision_fresh_minutes: 5, ...risk } });
const radar = (over = {}) => ({ generated_at: new Date(OPEN - 120000).toISOString(), candidate_count: 0, coverage: { symbols_scanned: 50 }, market: { is_open: true }, ...over });
const state = (over = {}) => ({ server_time: OPEN, helpers: { wake: { enabled: false } }, radar: radar(),
  news: { stale: false, age_minutes: 2, received_at: OPEN - 120000, items: [] }, board: account(2), ...over });
const closed = (over = {}) => state({ server_time: SAT, radar: { generated_at: '2026-12-24T18:00:00Z', market: { is_open: false, next_open: '2026-12-28T09:30:00-05:00' } },
  news: { stale: true, age_minutes: 2880, received_at: SAT - 2880 * 60000, items: [] }, board: account(180, {}, {}, SAT), ...over });
const seen = (S, h = health()) => look(panel(S, h));

test('green only when every part is really working', () => {
  const html = panel(state(), health());
  assert.deepEqual(look(html), { state: 'ok', rows: 'ok ok ok ok ok', open: false });
  assert.match(html, /Everything is working/); assert.match(html, /never means a trade is safe/);
});
test('a closed market is resting, never green', () => {
  const html = panel(closed(), health());
  assert.deepEqual(look(html), { state: 'rest', rows: 'rest rest ok rest rest', open: false });
  assert.doesNotMatch(html, /Everything is working/);
  assert.match(html, /Nothing has tested it since/);
});
test('a dead key shows even while the market is closed, with the fix and a safe link', () => {
  const html = panel(closed(), health({ scanner: { state: 'problem', text: 'Alpaca refused the scanner&s key.', since: '2026-12-27T05:17:40Z', fix: 'Put a key in.', link: 'https://github.com/x/settings/secrets/actions' } }));
  assert.deepEqual(look(html), { state: 'problem', rows: 'problem rest ok rest rest', open: true });
  assert.match(html, /1 thing needs attention/); assert.match(html, /Since /); assert.match(html, /To fix it:/); assert.match(html, /href="https:\/\/github\.com\/x/);
  assert.doesNotMatch(panel(closed(), health({ scanner: { state: 'problem', text: 'x', fix: 'y', link: 'javascript:alert(1)' } })), /javascript:/);
});
test('missing, failed, old or odd checks are never green', () => {
  assert.equal(seen(state(), null).state, 'checking');
  for (const h of [{ failed: true, checks: [] }, health({}, Date.now() - 16 * 60000), health({ scanner: { state: 'fine' } }), health({ chart: { state: 'fine' } }), { ...health(), checked_at: 'x' }, { ...health(), checked_at: new Date(OPEN + 1000).toISOString() }, { ...health(), arrived: Date.now() + 60000 },
    { ...health(), arrived: Date.now() - 16 * 60000 }, { ...health(), server_time: undefined }, { ...health(), arrived: undefined }])
    assert.equal(seen(state(), h).state, 'unknown');
  for (const gone of [{ radar: null }, { news: null }, { board: { snapshot: null } }]) assert.equal(seen(state(gone)).state, 'unknown', JSON.stringify(gone));
});
test('an old scanner pass is history, not an all-clear', () => {
  assert.match(seen(state(), health({ scanner: { at: new Date(OPEN - 31 * 60000).toISOString() } })).rows, /^unknown/);
  for (const at of [undefined, 'x', new Date(OPEN + 1000).toISOString()]) assert.match(seen(state(), health({ scanner: { at } })).rows, /^unknown/);
});
test('a scan counts only when it says what it covered', () => {
  const bad = [{ coverage: undefined }, { coverage: { symbols_scanned: 0 } }, { coverage: undefined, candidate_count: 3 }, { coverage: { symbols_scanned: 5, discovery_failures: ['movers'] } },
    { coverage: { symbols_scanned: 5, discovery_failures: ['movers'], market_filter: { passed: false } } }, { coverage: { market_filter: { passed: false } } },
    { candidate_count: null }, { arrived_via: 'nightly copy' }];
  for (const over of bad) assert.match(seen(state({ radar: radar(over) })).rows, /^ok unknown/, JSON.stringify(over));
  assert.equal(seen(state({ radar: radar({ coverage: { symbols_scanned: 50, market_filter: { passed: false } } }) })).state, 'ok');
});
test('news needs a real, current receipt', () => {
  for (const news of [{ stale: false }, { stale: false, age_minutes: NaN, received_at: OPEN }, { stale: false, age_minutes: -1, received_at: OPEN }, { stale: false, age_minutes: 0, received_at: OPEN + 1000 }, { stale: false, age_minutes: 1 }])
    assert.equal(seen(state({ news })).rows, 'ok ok ok unknown ok', JSON.stringify(news));
  assert.equal(seen(state({ news: { stale: false, age_minutes: 90, received_at: OPEN - 5400000 } })).rows, 'ok ok ok problem ok');
});
test('account numbers follow the same five-minute rule as the risk notice', () => {
  // Tonight's board: about two hours old, "stale: false", but refresh_required.
  const two = panel(state({ board: account(110) }), health());
  assert.deepEqual(look(two), { state: 'old', rows: 'ok ok ok ok old', open: false });
  assert.doesNotMatch(two, /Everything is working/); assert.match(two, /Too old for a trade decision/);
  assert.equal(seen(state({ board: account(2, {}, { state: 'risk_unverified' }) })).state, 'old');
  for (const board of [account(2, { completeness: 'partial' }), account(-3), account(2, { observed_at: null }), account(2, {}, { decision_fresh_minutes: undefined }), { ...account(2), risk_status: undefined }])
    assert.equal(seen(state({ board })).state, 'unknown', JSON.stringify(board));
  assert.equal(seen(closed({ board: account(180, {}, { emphasis: 'attention' }, SAT) })).rows, 'rest rest ok rest old');
});
test('in market hours a stopped scan and old news both count', () => {
  const html = panel(state({ radar: radar({ generated_at: new Date(OPEN - 3600000).toISOString() }), news: { stale: true, age_minutes: 60, received_at: OPEN - 3600000 } }), health());
  assert.equal(look(html).rows, 'ok problem ok problem ok'); assert.match(html, /2 things need attention/);
});
test('it stays the way Casey left it', () => {
  assert.equal(look(panel(state(), health({ chart: { state: 'problem', text: 'x' } }), false)).open, false);
  assert.equal(look(panel(state(), health(), true)).open, true);
});
test('the ask button says honestly who will hear it', () => {
  const wake = (claude, grok, enabled = true) => panel(state({ helpers: { wake: { enabled, claude, grok } } }), health());
  assert.match(wake({ set_up: true }, { set_up: true }), /tries to wake Claude and Grok/);
  assert.match(wake({ set_up: true, last_problem: 'answered 500' }, { set_up: true }), /tries to wake Grok\./);
  for (const html of [wake({ set_up: true }, {}, false), wake({}, {}), panel(state({ helpers: undefined }), health())])
    assert.match(html, /see it when they next check in/);
});
test('text from outside is escaped', () => {
  const html = panel(state(), health({ scanner: { text: '<img src=x>' } }));
  assert.doesNotMatch(html, /<img/);
});
