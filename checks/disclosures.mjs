// The disclosed-trades panel. Empty and unavailable must be explicit, the delay
// must be in the panel itself, and nothing may rank or suggest copying a filing.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const start = source.indexOf('  function daySpan(');
const end = source.indexOf('  function filingsPanel(');
assert.ok(start > 0 && end > start, 'disclosures panel functions are in app.js');
const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const render = (disclosures, serverTime) => new Function('S', 'esc', 'sinceWords',
  `${source.slice(start, end)}; return disclosuresPanel();`)(
  { disclosures, server_time: serverTime },
  escape,
  (n) => `${n} seconds ago`,
);

const NOW = Date.parse('2026-12-13T12:00:00Z');
const caveat = 'Disclosed after the fact. The law allows up to 45 days, so most of this is weeks old. On 10 NVDA congressional filings we measured, the middle gap was 26 days and the longest was 44.';

test('a filing shows who, the symbol, both dates and the gap in plain words', () => {
  const html = render({
    state: 'filings',
    checked_at: NOW - 60_000,
    caveat,
    items: [{
      id: 'abc', who: 'Maria Salazar', chamber: 'House', symbol: 'NVDA', side: 'buy', side_words: 'buy',
      traded_on: '2026-11-05', filed_on: '2026-12-12', amount: '$1,001 - $15,000',
      url: 'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2026/1.pdf',
    }],
  }, NOW);
  assert.match(html, /data-disclosures-state="filings"/);
  assert.match(html, /Maria Salazar/);
  assert.match(html, /NVDA/);
  assert.match(html, /buy/);
  assert.match(html, /Traded Nov 5, 2026 \(38 days ago\), disclosed Dec 12, 2026 \(yesterday\)/);
  assert.match(html, /Filed 37 days after the trade/);
  assert.match(html, /45 days/);
  assert.match(html, /26 days/);
  assert.match(html, /44/);
  assert.match(html, /disclosures-clerk\.house\.gov/);
  assert.doesNotMatch(html, /follow|ranking|smart money|leaderboard|top trader|score/i);
});

test('empty, never-checked and unavailable are explicit and not a quiet market', () => {
  assert.match(render(undefined, NOW), /data-disclosures-state="unavailable"/);
  assert.match(render(undefined, NOW), /not that nobody traded/);
  assert.match(render({ state: 'never', caveat, items: [] }, NOW), /has not been checked yet/);
  assert.match(render({ state: 'empty', caveat, items: [] }, NOW), /empty list, not a quiet market/);
  const failed = render({ state: 'failed', caveat, error: 'copy answered 503', items: [] }, NOW);
  assert.match(failed, /data-disclosures-state="failed"/);
  assert.match(failed, /copy answered 503/);
});

test('a name or symbol cannot break out of the row', () => {
  const html = render({
    state: 'filings', checked_at: NOW, caveat, items: [{
      id: 'x', who: '<script>', chamber: 'House', symbol: 'AAA', side: 'sell', side_words: 'sell',
      traded_on: '2026-12-01', filed_on: '2026-12-12', amount: null, url: null,
    }],
  }, NOW);
  assert.match(html, /&#60;script&#62;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /No official filing link was stored/);
});

test('a filing shows its actual trade and filing dates beside the plain-language lag', () => {
  const html = render({
    state: 'filings', checked_at: NOW, caveat, items: [{
      id: 'd1', who: 'Bea Senate', chamber: 'Senate', symbol: 'QQQ', side: 'sell', side_words: 'sell',
      traded_on: '2026-12-01', filed_on: '2026-12-09', amount: null, url: null,
    }, {
      id: 'd2', who: 'Cal House', chamber: 'House', symbol: 'MSFT', side: 'buy', side_words: 'buy',
      traded_on: '2025-12-31', filed_on: '2025-12-31', amount: null, url: null,
    }],
  }, NOW);
  assert.match(html, /Traded Dec 1, 2026 \(12 days ago\), disclosed Dec 9, 2026 \(4 days ago\)\. Filed 8 days after the trade\./);
  assert.match(html, /Traded Dec 31, 2025 \(\d+ days ago\), disclosed Dec 31, 2025 \(\d+ days ago\)\. Filed the same day as the trade\./);
});

test('a filing dated before its trade is not described as filed the same day', () => {
  const html = render({
    state: 'filings', checked_at: NOW, caveat, items: [{
      id: 'd3', who: 'Dee House', chamber: 'House', symbol: 'AAPL', side: 'buy', side_words: 'buy',
      traded_on: '2026-12-10', filed_on: '2026-12-08', amount: null, url: null,
    }, {
      id: 'd4', who: 'Eli House', chamber: 'House', symbol: 'AAPL', side: 'buy', side_words: 'buy',
      traded_on: 'not a date', filed_on: '2026-12-08', amount: null, url: null,
    }],
  }, NOW);
  assert.match(html, /Filed 2 days before the trade, which cannot be right\./);
  assert.doesNotMatch(html, /Filed the same day as the trade/);
  assert.match(html, /Traded an unknown date/);
});

test('rows left out for impossible dates are counted in plain words, and nothing is said when there are none', () => {
  const view = (left_out) => render({ state: 'empty', caveat, items: [], left_out }, NOW);
  assert.match(view(3), /3 filings were left out because the dates in the source can't be right/);
  assert.match(view(1), /1 filing was left out/);
  assert.doesNotMatch(view(0), /left out/);
  assert.doesNotMatch(view(undefined), /left out/);
});
