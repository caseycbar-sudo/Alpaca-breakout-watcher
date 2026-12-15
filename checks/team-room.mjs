// Team room: Needs-you is explicit when empty, and a stale status says so.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const start = source.indexOf('  function teamCards()');
const end = source.indexOf('  function renderToday()');
assert.ok(start > 0 && end > start, 'team room functions are in app.js');
const escape = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const render = (state, need) => new Function('S', 'needsYou', 'esc', 'sinceWords', 'plainText',
  `${source.slice(start, end)}; return teamRoom();`)(
  state,
  () => need,
  escape,
  (n) => `${n} seconds ago`,
  (t) => String(t || ''),
);

const NOW = Date.parse('2026-12-13T12:00:00Z');

test('an empty Needs-you box says so, and a stale card is marked', () => {
  const html = render({
    server_time: NOW,
    chat: { messages: [] },
    team_status: [
      { agent_id: 'grok', name: 'Grok', doing: 'Writing the team room', at: NOW - 3 * 60 * 60 * 1000, stale: true },
      { agent_id: 'claude', name: 'Claude', doing: null, at: null, stale: false },
    ],
  }, { total: 0, questions: [], approvals: [] });
  assert.match(html, /data-needs-you="empty"/);
  assert.match(html, /Nothing is waiting on you/);
  assert.match(html, /data-ai="grok" data-stale="yes"/);
  assert.match(html, /stale/);
  assert.match(html, /Writing the team room/);
  assert.match(html, /data-ai="chatgpt"/);
  assert.match(html, /Nothing recorded yet/);
  assert.doesNotMatch(html, /order|buy|sell/i);
});

test('Needs you lists an open question and a plan waiting on Casey', () => {
  const html = render({
    server_time: NOW,
    chat: { messages: [] },
    team_status: [],
  }, {
    total: 2,
    questions: [{ author_name: 'Claude', question: 'Which chart?' }],
    approvals: [{ symbol: 'QQQ' }],
  });
  assert.match(html, /data-needs-you="waiting"/);
  assert.match(html, /Which chart\?/);
  assert.match(html, /Plan QQQ is waiting for your approval/);
  assert.doesNotMatch(html, /Nothing is waiting on you/);
});
