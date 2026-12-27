// Chart bars (ChatGPT #959 on job #33): a bar with a missing close is dropped,
// never drawn as zero, and an all-missing series leaves nothing to draw, so the
// chart shows its empty state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('function barPoints'), src.indexOf('async function loadBars'));
const {barPoints,chartSeries,chartNewsAnchor} = new Function(`${body}; return {barPoints,chartSeries,chartNewsAnchor};`)();
const t = '2026-12-03T15:00:00Z';

test('a valid bar becomes a point at its close', () => {
  assert.deepEqual(barPoints([{ t, c: 100.5 }]), [{ time: Date.parse(t) / 1000 + 300, value: 100.5, start: Date.parse(t)/1000 }]);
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

const at = s=>Date.parse(s);
test('completed close replaces in-interval samples and exact boundary; later sample must follow close',()=>{
  const bars=barPoints([{t:'2026-12-24T14:30:00Z',c:105}]);
  const samples=[{t:at('2026-12-24T14:32:00Z'),p:101},{t:at('2026-12-24T14:35:00Z'),p:104},{t:at('2026-12-24T14:35:00.500Z'),p:104.5},{t:at('2026-12-24T14:35:15Z'),p:106}];
  assert.deepEqual(chartSeries(bars,samples),{rows:[{time:at('2026-12-24T14:35:00Z')/1000,value:105},{time:at('2026-12-24T14:35:15Z')/1000,value:106}],hasBars:true,hasTicks:true,firstObservedFrom:at('2026-12-24T14:30:00Z')/1000});
});
test('separates prior Eastern bar-start date from newer-day samples even when bar ends at midnight',()=>{
  const bars=barPoints([{t:'2026-12-24T04:55:00Z',c:105}]); // Dec 23 23:55 ET
  const s=chartSeries(bars,[{t:at('2026-12-24T05:00:15Z'),p:106}]);
  assert.deepEqual(s.rows,[{time:at('2026-12-24T05:00:15Z')/1000,value:106}]);
  assert.equal(s.hasBars,false);assert.equal(s.hasTicks,true);
  const only=chartSeries(bars,[{t:at('2026-12-24T05:00:00Z'),p:999}]);
  assert.deepEqual(only.rows,[{time:at('2026-12-24T05:00:00Z')/1000,value:105}]);
});
test('tick-only mode separates dates, sorts and keeps latest same-second sample; empty/no-key has no prices',()=>{
  const s=chartSeries([],[
    {t:at('2026-12-24T14:30:00.500Z'),p:105},{t:at('2026-12-23T14:35:00Z'),p:90},
    {t:at('2026-12-24T14:30:00Z'),p:104},{t:at('2026-12-24T14:31:00Z'),p:106},{t:NaN,p:99}]);
  assert.deepEqual(s.rows.map(r=>r.value),[105,106]);
  assert.deepEqual(chartSeries([],[]).rows,[]);
  assert.match(src,/Market data is not configured\. No prices available\./);
  assert.match(src,/The Lab found this breakout setup lost money after costs/);
});

test('news retains genuine publication timestamp, anchors to existing price only and does not mutate series',()=>{
  const bars=barPoints([{t:'2026-12-24T14:30:00Z',c:105}]);
  const {rows,firstObservedFrom}=chartSeries(bars,[{t:at('2026-12-24T14:35:15Z'),p:106}]);
  const before=JSON.stringify(rows);
  assert.deepEqual(chartNewsAnchor(rows,firstObservedFrom,'2026-12-24T14:32:30Z'),{time:at('2026-12-24T14:35:00Z')/1000,publishedMs:at('2026-12-24T14:32:30Z')});
  assert.equal(JSON.stringify(rows),before);
  for(const stamp of ['invalid','2026-12-24T14:29:59Z','2026-12-24T14:35:16Z'])assert.equal(chartNewsAnchor(rows,firstObservedFrom,stamp),null);
  assert.match(src,/chartStamp\(mark\.publishedMs\)/);
});
