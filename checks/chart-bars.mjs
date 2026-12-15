// Chart bars (ChatGPT #959 on job #33): a bar with a missing close is dropped,
// never drawn as zero, and an all-missing series leaves nothing to draw, so the
// chart shows its empty state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('function barPoints'), src.indexOf('async function loadBars'));
const barPoints = new Function(`${body}; return barPoints;`)();
const t = '2026-12-03T15:00:00Z';

test('a valid bar becomes a point at its close', () => {
  assert.deepEqual(barPoints([{ t, c: 100.5 }]), [{ time: Date.parse(t) / 1000, value: 100.5 }]);
  assert.deepEqual(barPoints([{ t, c: '100.5' }]).map((p) => p.value), [100.5]);
});

test('a null, blank, missing or non-numeric close is dropped, not drawn as zero', () => {
  for (const c of [null, '', '   ', undefined, 'n/a', NaN, 0, -1, true, {}]) {
    assert.deepEqual(barPoints([{ t, c }]), [], `close ${JSON.stringify(c)}`);
  }
});

test('only the bad bars are dropped from a mixed series', () => {
  const rows = barPoints([{ t, c: 10 }, { t: '2026-12-03T15:05:00Z', c: null }, { t: '2026-12-03T15:10:00Z', c: 11 }]);
  assert.deepEqual(rows.map((r) => r.value), [10, 11]);
});

test('an all-missing series gives no points, and loadBars then reports it as not ok', () => {
  assert.deepEqual(barPoints([{ t, c: null }, { t, c: '' }]), []);
  assert.deepEqual(barPoints(null), []);
  assert.match(src, /state: rows\.length \? "ok" : /);
});

test('a bad timestamp is dropped', () => {
  assert.deepEqual(barPoints([{ t: 'not a time', c: 10 }, { c: 10 }]), []);
});

test('the chart leaves room after the newest point for the crossed label', () => {
  assert.match(src, /rightOffset: \d+/);
});
