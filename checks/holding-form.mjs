// Hub job #15. ChatGPT returned the holding work because the server required
// quantity, average cost, observation time and source, but the "I already own
// this" button sent record_kind alone, so Casey's own correction could never
// succeed. These checks run the real form functions from public/app.js and tie
// what they send to what the record-kind route in src/index.ts forwards.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const route = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const start = source.indexOf('  function holdingFormHtml(');
const end = source.indexOf('  function planHtml(');
assert.ok(start > 0 && end > start, 'holding form functions were not found before planHtml');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const { holdingFormHtml, holdingPayload } = new Function('esc',
  `${source.slice(start, end)}; return { holdingFormHtml, holdingPayload };`)(esc);

// The form's datetime-local field is read in the browser's own time zone, so
// "now" is too. A fixed UTC instant failed this check west of UTC.
const NOW = new Date('2026-12-11T20:00').getTime();
const good = { quantity: '2', average_cost: '512.40', observed_at: '2026-12-11T14:55', observed_source: 'Robinhood app' };

test('the button opens the evidence form instead of posting record_kind alone', () => {
  const handler = source.slice(source.indexOf('if (t.dataset.planKind === "existing_holding")'));
  assert.match(handler.slice(0, 400), /openSheet\("I already own this", holdingFormHtml\(/);
  // The only place a holding is posted is the sheet's submit handler, with the payload.
  const posts = source.match(/record-kind`, \{ record_kind: kind \}/g) || [];
  assert.equal(posts.length, 1, 'the bare record_kind post should remain only for turning a holding back into a plan');
  assert.match(source, /record-kind`, result\.body\)/);
});

test('the form asks for every fact the server checks', () => {
  const html = holdingFormHtml({ id: 'p-1', symbol: 'QQQ' }, NOW);
  for (const name of ['quantity', 'average_cost', 'observed_at', 'observed_source']) {
    assert.match(html, new RegExp(`name="${name}"`), `missing ${name}`);
  }
  assert.match(html, /role="alert"/, 'errors need somewhere visible to go');
  assert.match(html, /nothing here buys or sells/);
});

test('a complete form produces exactly the fields the route forwards', () => {
  const { body, error } = holdingPayload(good, NOW);
  assert.equal(error, undefined);
  assert.deepEqual(Object.keys(body).sort(), ['average_cost', 'observed_at', 'observed_source', 'quantity', 'record_kind']);
  assert.equal(body.record_kind, 'existing_holding');
  assert.equal(body.quantity, 2);
  assert.equal(body.average_cost, 512.4);
  const block = route.slice(route.indexOf('/record-kind$/'), route.indexOf('/record-kind$/') + 900);
  for (const key of Object.keys(body)) assert.match(block, new RegExp(`body\\.${key}`), `route drops ${key}`);
});

test('each missing or impossible fact is named, never sent', () => {
  const cases = [
    [{ quantity: '' }, /how many shares/],
    [{ quantity: '0' }, /more than zero/],
    [{ average_cost: '' }, /average cost/],
    [{ average_cost: '-1' }, /average cost/],
    [{ observed_at: '' }, /when you read/],
    [{ observed_at: '2026-12-12T09:00Z' }, /in the future/],
    [{ observed_source: '   ' }, /where you read/],
  ];
  for (const [over, message] of cases) {
    const out = holdingPayload({ ...good, ...over }, NOW);
    assert.equal(out.body, undefined, JSON.stringify(over));
    assert.match(out.error, message, JSON.stringify(over));
  }
});

// Illustrative numbers shaped like the QQQ and PSQ cases (a fractional share of
// a high-priced ETF, a few shares of a cheap one), not the actual positions.
test('fractional and whole-share holdings like the QQQ and PSQ cases pass', () => {
  for (const row of [{ quantity: '0.0731', average_cost: '615.62' }, { quantity: '1.42', average_cost: '28.14' }]) {
    assert.ok(holdingPayload({ ...good, ...row }, NOW).body, JSON.stringify(row));
  }
});
