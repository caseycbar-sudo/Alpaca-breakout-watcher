import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('  function closableSignoffs('), source.indexOf('  function closeSignoffsSheet('));
const { closableSignoffs, closeSignoffs } = new Function(`${body}; return { closableSignoffs, closeSignoffs };`)();
const sign = (task_id) => ({ task_id, title: `Job ${task_id}`, by: 'chatgpt', message_id: 959 });
const job = (id, extra = {}) => ({ id, status: 'review', owner_id: 'claude', evidence: 'PR #53', version: 4, ...extra });

test('only open review jobs with evidence that Casey does not own are offered', () => {
  const jobs = [job(1), job(2, { owner_id: 'casey' }), job(3, { evidence: '  ' }), job(4, { status: 'done' })];
  const { ready, skipped } = closableSignoffs([1, 2, 3, 4, 5].map(sign), jobs);
  assert.deepEqual(ready.map((s) => [s.task_id, s.version]), [[1, 4]]);
  assert.deepEqual(skipped.map((s) => s.task_id), [2, 3, 4, 5]);
  assert.match(skipped[0].why, /your own job/);
  assert.match(skipped[1].why, /no evidence/);
});

test('each job is closed with its own version and a note naming the sign-off', async () => {
  const calls = [];
  const { closed, failed } = await closeSignoffs([{ ...sign(15), version: 7 }, { ...sign(33), message_id: 962, version: 2 }], async (path, data) => { calls.push([path, data]); return {}; });
  assert.deepEqual(closed, [15, 33]);
  assert.deepEqual(failed, []);
  assert.deepEqual(calls[0], ['/api/tasks/15', { action: 'complete', expected_version: 7, note: 'Signed off by chatgpt in chat #959. Closed with "Close all".' }]);
  assert.equal(calls[1][1].expected_version, 2);
  assert.match(calls[1][1].note, /chat #962/);
});

test('one refusal does not stop the rest, and is reported', async () => {
  const { closed, failed } = await closeSignoffs([1, 2, 3].map((id) => ({ ...sign(id), version: 1 })), async (path) => {
    if (path.endsWith('/2')) throw new Error('Someone changed this job. Reload.');
  });
  assert.deepEqual(closed, [1, 3]);
  assert.deepEqual(failed, [{ task_id: 2, why: 'Someone changed this job. Reload.' }]);
});
