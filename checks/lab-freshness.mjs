import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const functions = source.slice(source.indexOf('  function labPublicationStatus('), source.indexOf('  function renderLab()'));
const escape = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const render = research => new Function('S', 'esc', 'zonedMs', `${functions}; return labLatestPanel();`)({research}, escape, v => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);
test('Lab tab exposes the current published report and failed refresh separately', () => {
  const html = render({ headline: '771 modeled setups; no edge proven', generated_at: '2026-12-26T01:13:26Z',
    read_at: Date.parse('2026-12-26T13:00:00Z'), last_attempt_at: Date.parse('2026-12-26T13:30:00Z'),
    problem: 'Source failed', window:{start:'2026-09-01',end:'2026-12-24'}, symbols_studied:20,
    swing:{signals:{sleeves:[{symbol:'QQQ',signal:'CASH',as_of:'2026-12-24'}]}}});
  assert.match(html, /771 modeled setups/);
  assert.match(html, /2026-12-26 01:13:26 UTC/);
  assert.match(html, /Last successful read: 2026-12-26 13:00:00 UTC/);
  assert.match(html, /Last attempted read: 2026-12-26 13:30:00 UTC/);
  assert.match(html, /Showing the last good report. Source failed/);
  assert.match(html, /QQQ: CASH as of 2026-12-24/);
  assert.match(html, /not proof of complete bar coverage/);
  assert.match(source, /\$\{labLatestPanel\(\)\}/);
  assert.match(source, /toast\(result.problem \|\| result.unavailable \?/);
});
test('unavailable report has no fabricated headline, publication or read time', () => {
  const html = render({ unavailable:'Not reachable' });
  assert.match(html, /Not reachable/);
  assert.match(html, /publication: not reported/);
  assert.match(html, /Last successful read: not reported/);
});
