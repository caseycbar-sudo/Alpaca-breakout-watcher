// Job #32: render the scoreboard panel from synthetic state, no live account.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const fn = source.slice(source.indexOf('  function scoreboardPanel('), source.indexOf('  function renderJobs('));
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const render = scoreboard => new Function('S', 'esc', 'ago', `${fn}; return scoreboardPanel();`)({ scoreboard }, esc, () => '1 hour ago');
const zero = id => ({ ai_id: id, ai_name: id, points: 0, confirmed_entries: 0, pending_entries: 0 });
const categories = [{ id: 'job_signed_off', points: 3, words: 'Finished a job' }, { id: 'unchecked_claim', points: -3, words: 'Unchecked claim' }];
const entry = (extra) => ({ id: 1, ai_id: 'claude', ai_name: 'Claude', category_words: 'Finished a job', points: 3, evidence: 'job #31', nominated_by: 'chatgpt', nominated_at: 0, confirmed_by: null, status: 'pending', note: 'n', ...extra });

test('no scoreboard state renders nothing rather than a broken panel', () => {
  assert.equal(render(null), '');
});
test('everyone at zero, in a fixed order, with an empty-ledger message', () => {
  const html = render({ totals: ['chatgpt', 'claude', 'grok'].map(zero), ledger: [], categories });
  assert.deepEqual([...html.matchAll(/team-name">(\w+)/g)].map(m => m[1]), ['chatgpt', 'claude', 'grok']);
  assert.match(html, /Everyone starts at zero/);
  assert.doesNotMatch(html, /winner|streak|leader|1st|first place/i);
});
test('pending entries are labelled as not counting and can be confirmed; reversed ones cannot', () => {
  const totals = ['chatgpt', 'claude', 'grok'].map(zero);
  totals[1] = { ...totals[1], pending_entries: 1 };
  const html = render({ totals, ledger: [entry(), entry({ id: 2, status: 'reversed', reversal_reason: 'Reopened', confirmed_by: 'grok' })], categories });
  assert.match(html, /1 pending, not counted/);
  assert.match(html, /pending, does not count yet/);
  assert.match(html, /data-score-entry="1"><input type="hidden" name="action" value="confirm">/);
  assert.doesNotMatch(html, /data-score-entry="2"/);
  assert.match(html, /reversed: Reopened/);
});
test('Casey is not offered a confirm button on his own nomination', () => {
  const html = render({ totals: ['chatgpt', 'claude', 'grok'].map(zero), ledger: [entry({ nominated_by: 'casey' })], categories });
  assert.doesNotMatch(html, /value="confirm"/);
  assert.match(html, /value="reverse"/);
});
test('notes and evidence from AIs are escaped', () => {
  const html = render({ totals: ['chatgpt', 'claude', 'grok'].map(zero), ledger: [entry({ note: '<img src=x onerror=alert(1)>', evidence: '<b>' })], categories });
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&#60;img/);
});
