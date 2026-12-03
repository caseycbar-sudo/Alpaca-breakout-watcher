// The breakout "crossed" marker (ChatGPT #822, #827): only two consecutive
// fresh trades in one session on opposite sides of the level count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('function markCrossings'), src.indexOf('function tickTime'));
const markCrossings = new Function(`${body}; return markCrossings;`)();
const tile = (side, t, stale = false, level = 700) => ({ symbol: 'SPY', side, trade_at: t, stale, breakout_level: level });

test('first load shows only above or below', () => {
  const h = {};
  const [t] = markCrossings([tile('above', '2026-12-03T15:00:01Z')], h, true);
  assert.equal(t.crossed, null);
});
test('two fresh trades across the level mark a crossing', () => {
  const h = {};
  markCrossings([tile('below', '2026-12-03T15:00:01Z')], h, true);
  const [t] = markCrossings([tile('above', '2026-12-03T15:00:16Z')], h, false);
  assert.equal(t.crossed, 'up');
});
test('a gap resets: no crossing claimed across it', () => {
  const h = {};
  markCrossings([tile('below', '2026-12-03T15:00:01Z')], h, true);
  const [t] = markCrossings([tile('above', '2026-12-03T15:05:00Z')], h, true);
  assert.equal(t.crossed, null);
});
test('a stale tile breaks the chain', () => {
  const h = {};
  markCrossings([tile('below', '2026-12-03T15:00:01Z')], h, true);
  markCrossings([tile(null, '2026-12-03T15:00:01Z', true)], h, false);
  const [t] = markCrossings([tile('above', '2026-12-03T15:00:31Z')], h, false);
  assert.equal(t.crossed, null);
});
test('the same trade seen twice is not two trades', () => {
  const h = {};
  markCrossings([tile('below', '2026-12-03T15:00:01Z')], h, true);
  const [t] = markCrossings([tile('above', '2026-12-03T15:00:01Z')], h, false);
  assert.equal(t.crossed, null);
});
test('a new session does not cross from yesterday', () => {
  const h = {};
  markCrossings([tile('below', '2026-12-02T20:59:00Z')], h, true);
  const [t] = markCrossings([tile('above', '2026-12-03T14:31:00Z')], h, false);
  assert.equal(t.crossed, null);
});
test('an older trade arriving late does not cross', () => {
  const h = {};
  markCrossings([tile('below', '2026-12-03T15:00:20Z')], h, true);
  const [t] = markCrossings([tile('above', '2026-12-03T15:00:05Z')], h, false);
  assert.equal(t.crossed, null);
});
test('a revised breakout level resets instead of crossing', () => {
  const h = {};
  markCrossings([tile('below', '2026-12-03T15:00:01Z', false, 700)], h, true);
  const [t] = markCrossings([tile('above', '2026-12-03T15:00:16Z', false, 690)], h, false);
  assert.equal(t.crossed, null);
});
