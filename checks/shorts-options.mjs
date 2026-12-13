// Job #29: the shorts and options panel is context only. Current rules are
// stocks and ETFs, and the hub has no order path. These checks run the real
// panel function from public/app.js and keep it that way.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const start = source.indexOf('  function shortsOptionsPanel(');
const end = source.indexOf('\n  }\n', start) + 4;
const body = source.slice(start, end);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const make = (S) => new Function('S', 'esc', `${body}; return shortsOptionsPanel();`)(S, esc);

test('the panel says research only, not an order, and quotes the current rule', () => {
  const html = make({ rules: { current: { instruments: 'Stocks and ETFs only' } } });
  assert.match(html, /Shorts and options — research only/);
  assert.match(html, /Not an order/);
  assert.match(html, /cannot place, change or cancel any order/);
  assert.match(html, /Stocks and ETFs only/);
});

test('it still states the limit when the rules have not loaded', () => {
  assert.match(make({}), /stocks and ETFs only/);
});

test('it offers no action and computes nothing', () => {
  assert.doesNotMatch(body, /<button|<form|<input|data-plan|api\(|fetch\(/);
  assert.doesNotMatch(body, /buying_power|margin_|Math\.|\$\{[^}]*[*\/+-]/);
  assert.doesNotMatch(body, /\b(buy now|sell now|consider|opportunity|place an order)\b/i);
});

test('it is shown on the Research tab whether or not the lab loaded', () => {
  const render = source.slice(source.indexOf('  function renderResearch() {'), source.indexOf('  const RENDER = {'));
  assert.equal((render.match(/shortsOptionsPanel\(\)/g) || []).length, 2);
});
