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
const health = (over = {}, at = Date.now()) => ({ checked_at: new Date(at).toISOString(), checks: [
  { id: 'scanner', state: 'ok', text: 'The last scanner run passed.', ...over.scanner }, { id: 'chart_key', state: 'ok', text: 'Alpaca answered with a price.', ...over.chart }] });
const state = (over = {}) => ({ server_time: OPEN, helpers: { wake: { enabled: false } },
  radar: { generated_at: new Date(OPEN - 120000).toISOString(), candidate_count: 0, coverage: { symbols_scanned: 50 }, market: { is_open: true } },
  news: { stale: false, age_minutes: 2, items: [] },
  board: { snapshot: { stale: false, age_words: '10 minutes', reported_by: 'Grok' }, risk_status: { emphasis: 'quiet' } }, ...over });
const closed = (over = {}) => state({ server_time: SAT, radar: { generated_at: '2026-12-24T18:00:00Z', market: { is_open: false, next_open: '2026-12-28T09:30:00-05:00' } },
  news: { stale: true, age_minutes: 2880, items: [] }, board: { snapshot: { stale: true, age_words: '3 hours', reported_by: 'Grok' }, risk_status: { emphasis: 'quiet' } }, ...over });

test('green only when every part is really working', () => {
  const html = panel(state(), health());
  assert.deepEqual(look(html), { state: 'ok', rows: 'ok ok ok ok ok', open: false });
  assert.match(html, /Everything is working/);
});
test('a closed market is resting, not broken and not hidden', () => {
  const html = panel(closed(), health());
  assert.deepEqual(look(html), { state: 'ok', rows: 'ok rest ok rest rest', open: false });
  assert.match(html, /Some parts are resting/);
});
test('a dead key shows even while the market is closed, with the fix and a safe link', () => {
  const html = panel(closed(), health({ scanner: { state: 'problem', text: 'Alpaca refused the scanner&s key.', since: '2026-12-27T05:17:40Z', fix: 'Put a key in.', link: 'https://github.com/x/settings/secrets/actions' } }));
  assert.deepEqual(look(html), { state: 'problem', rows: 'problem rest ok rest rest', open: true });
  assert.match(html, /1 thing needs attention/); assert.match(html, /Since /); assert.match(html, /To fix it:/);
  assert.match(html, /href="https:&#47;|href="https:\/\/github\.com\/x/);
  const bad = panel(closed(), health({ scanner: { state: 'problem', text: 'x', fix: 'y', link: 'javascript:alert(1)' } }));
  assert.doesNotMatch(bad, /javascript:/);
});
test('missing, failed, old or odd answers are never green', () => {
  assert.equal(look(panel(state(), null)).state, 'checking');
  for (const h of [{ failed: true, checks: [] }, health({}, Date.now() - 16 * 60000), health({ scanner: { state: 'fine' } }), { checked_at: 'x', checks: [] }])
    assert.equal(look(panel(state(), h)).state, 'unknown');
  for (const gone of [{ radar: null }, { news: null }, { board: { snapshot: null } }])
    assert.equal(look(panel(state(gone), health())).state, 'unknown', JSON.stringify(gone));
});
test('partial coverage and the nightly copy are not called working', () => {
  const r = state().radar;
  assert.match(look(panel(state({ radar: { ...r, coverage: { symbols_scanned: 5, discovery_failures: ['movers'] } } }), health())).rows, /^ok unknown/);
  assert.match(look(panel(state({ radar: { ...r, arrived_via: 'nightly copy' } }), health())).rows, /^ok unknown/);
});
test('in market hours a stopped scan, old news and old account numbers all count', () => {
  const html = panel(state({ radar: { generated_at: new Date(OPEN - 3600000).toISOString(), market: { is_open: true } }, news: { stale: true, age_minutes: 60 },
    board: { snapshot: { stale: true, age_words: '3 hours', reported_by: 'Grok' }, risk_status: { emphasis: 'quiet' } } }), health());
  assert.equal(look(html).rows, 'ok problem ok problem problem');
  assert.match(html, /3 things need attention/);
});
test('old account numbers matter on a closed day if anything was open', () => {
  const html = panel(closed({ board: { snapshot: { stale: true, age_words: '3 hours', reported_by: 'Grok' }, risk_status: { emphasis: 'attention' } } }), health());
  assert.equal(look(html).rows, 'ok rest ok rest problem');
});
test('it stays the way Casey left it', () => {
  const bad = health({ chart: { state: 'problem', text: 'x' } });
  assert.equal(look(panel(state(), bad, false)).open, false);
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
