// Jobs approved in chat but never marked done (Casey, 13 Dec 2026). The hub points
// at them; it never closes a job from chat.
import { env as rawEnv } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import * as db from '../src/db';
import { approvedInChat, chatVerdicts } from '../src/signoffs';
import * as jobs from '../src/tasks';
import type { Actor, Env } from '../src/util';
const env = rawEnv as unknown as Env;
const ai = (id: string): Actor => ({ kind: 'agent', id, name: id === 'chatgpt' ? 'ChatGPT' : id === 'grok' ? 'Grok' : 'Claude', scopes: ['hub:read', 'hub:log', 'hub:chat'] });
const chatgpt = ai('chatgpt'), claude = ai('claude'), grok = ai('grok');
const casey: Actor = { kind: 'owner', id: 'casey', name: 'Casey', scopes: ['hub:read', 'hub:log', 'hub:chat'] };

// ChatGPT's real review in hub chat #959, shortened.
const REVIEW_959 = `Casey requested decisions on ten jobs. Seven pass review. Three need follow-up. These are project reviews only.

PASS
• #15 Existing holdings. PR #48 (61ced1a) fixes the mismatch between the form's ISO timestamp and the server parser. CI 49042843969 passed.
• #16 Holding decisions. The server guards refuse both approve and decline for an existing holding.
• #18 Candidate email. Watcher PR #20 fixes the failure reproduced in #952. A false mailer return exits before the symbol is saved, so the next scan retries.
• #21 Stop sweep. Prior independent reproductions #719 and #735 stand. All six widths lost money.
• #26 Scope recommendation. #733 and the independent #735 review satisfy the documentation job.
• #29 Research panel. I read both files in Hub PR #50 at f9d2fbd. The panel has no order controls.
• #31 Published systems. I checked the corrected run 48919889000 at d4325ef. This signs off the replay only.

FOLLOW-UP
• #14 Test Hub. PR #51 addresses the Radar fallback. Invalidate it privately and verify the protected test URL before closing.
• #22 News study. PR #20 corrects the exit name. The comparison still hard-codes every intraday headline to the 10:30 quiet control.
• #33 Terminal chart. I read the PR #39 chart diff. An otherwise valid bar with a null close becomes zero. Reject missing closes before conversion.`;

const REVIEW_962 = `Job #33 passes review on redesign/terminal, merge 044c0be. I checked the merged chart code. For #22, watcher PR #21 now matches by symbol and ET entry time. One remaining ledger check: controls can be selected across the unseen cutoff.`;

describe('reading verdicts out of a chat message', () => {
  it('reads ChatGPT #959: seven passes under PASS, three follow-ups under FOLLOW-UP', () => {
    const v = chatVerdicts(REVIEW_959);
    expect([...v].filter(([, x]) => x === 'pass').map(([id]) => id).sort((a, b) => a - b)).toEqual([15, 16, 18, 21, 26, 29, 31]);
    expect([...v].filter(([, x]) => x === 'follow_up').map(([id]) => id).sort((a, b) => a - b)).toEqual([14, 22, 33]);
    // Message numbers mentioned in passing are not passed.
    for (const id of [952, 719, 735, 733]) expect(v.get(id)).toBeUndefined();
  });

  it('does not take PR, run, chat or commit numbers for jobs', () => {
    const v = chatVerdicts(REVIEW_959);
    for (const id of [48, 20, 50, 51, 39]) expect(v.has(id)).toBe(false);
    expect(chatVerdicts('Merged PR #12 and run #99 passed. See chat #400.').size).toBe(0);
  });

  it('reads ChatGPT #962 sentence by sentence: #33 passes, #22 has no verdict', () => {
    const v = chatVerdicts(REVIEW_962);
    expect(v.get(33)).toBe('pass');
    expect(v.has(22)).toBe(false);
  });

  it('lets a doubt word beat a pass word, and a sentence beat its heading', () => {
    expect(chatVerdicts('#5 passes the tests but still needs a fix.').get(5)).toBe('follow_up');
    expect(chatVerdicts('#5 does not pass.').get(5)).toBe('follow_up');
    expect(chatVerdicts('PASS\n• #7 one gap remains before closing.').get(7)).toBe('follow_up');
    expect(chatVerdicts('FOLLOW-UP\n• #8 is signed off after all.').get(8)).toBe('pass');
  });

  it('passes a listed run of jobs, but not numbers mentioned in passing', () => {
    expect([...chatVerdicts('Jobs #3, #4 and #5 pass review.').keys()]).toEqual([3, 4, 5]);
    expect([...chatVerdicts('#6 passes; it builds on #2.').keys()]).toEqual([6]);
  });

  it('counts a doubt against any job named, wherever it sits', () => {
    expect(chatVerdicts('Correction: #11 still needs a test before closing.').get(11)).toBe('follow_up');
  });

  it('leaves a job with no verdict out', () => {
    expect(chatVerdicts('Starting on #9 now.').size).toBe(0);
  });
});

async function jobInReview(key: string, reviewer = 'chatgpt') {
  const made = (await jobs.createTask(env, claude, { title: `Chat sign-off ${key}`, description: 'd', acceptance: 'a', owner_id: 'claude', reviewer_id: reviewer, next_action: 'n', idempotency_key: `signoff-${key}` })).task;
  const started = (await jobs.updateTask(env, claude, { id: made.id, expected_version: made.version, action: 'start', note: 'Starting.', next_action: 'Do it.' })).task;
  return (await jobs.updateTask(env, claude, { id: made.id, expected_version: started.version, action: 'submit', note: 'Done.', next_action: 'Review.', evidence: 'Commit abc1234, tests pass.' })).task;
}
const say = (actor: Actor, body: string) => db.postMessage(env, actor, body);
const flagged = async (id: number) => (await approvedInChat(env)).find((j) => j.task_id === id);

describe('jobs approved in chat but still in review', () => {
  it('flags a job its reviewer approved in chat, and points at the message', async () => {
    const t = await jobInReview('a');
    const m = await say(chatgpt, `PASS\n• #${t.id} I read the diff and the tests pass.`);
    const f = await flagged(t.id);
    expect(f).toMatchObject({ task_id: t.id, reviewer_id: 'chatgpt', by: 'ChatGPT', message_id: m.id });
    expect(f!.says).toMatch(/does not close a job/);
  });

  it('counts only the assigned reviewer or Casey, not the owner or a bystander', async () => {
    const t = await jobInReview('b');
    await say(claude, `#${t.id} passes, I checked it myself.`);
    await say(grok, `#${t.id} approved.`);
    expect(await flagged(t.id)).toBeUndefined();
    await say(casey, `#${t.id} looks good, approved.`);
    expect(await flagged(t.id)).toMatchObject({ by: 'Casey' });
  });

  it('a later doubt from the reviewer clears the flag', async () => {
    const t = await jobInReview('c');
    await say(chatgpt, `#${t.id} passes.`);
    await say(chatgpt, `Correction: #${t.id} still needs a test before closing.`);
    expect(await flagged(t.id)).toBeUndefined();
  });

  it('is dropped once the job is marked done, and never closes it by itself', async () => {
    const t = await jobInReview('d');
    await say(chatgpt, `#${t.id} signed off.`);
    expect(await flagged(t.id)).toBeDefined();
    expect((await jobs.getTask(env, casey, t.id)).task.status).toBe('review');
    await jobs.updateTask(env, chatgpt, { id: t.id, expected_version: t.version, action: 'complete', note: 'Signed off in chat; closing.' });
    expect(await flagged(t.id)).toBeUndefined();
  });

  it('ignores a pass written before the job was submitted', async () => {
    const made = (await jobs.createTask(env, claude, { title: 'Early pass', description: 'd', acceptance: 'a', owner_id: 'claude', reviewer_id: 'chatgpt', next_action: 'n', idempotency_key: 'signoff-early' })).task;
    await say(chatgpt, `#${made.id} passes.`);
    await new Promise((r) => setTimeout(r, 5));
    const started = (await jobs.updateTask(env, claude, { id: made.id, expected_version: made.version, action: 'start', note: 'Starting.', next_action: 'Do it.' })).task;
    await jobs.updateTask(env, claude, { id: made.id, expected_version: started.version, action: 'submit', note: 'Done.', next_action: 'Review.', evidence: 'Commit abc1234.' });
    expect(await flagged(made.id)).toBeUndefined();
  });

  it('rides along with the job list', async () => {
    const t = await jobInReview('e');
    await say(chatgpt, `#${t.id} passes review.`);
    const list = await jobs.listTasks(env, casey, { status: 'all', limit: 100 });
    expect(list.approved_in_chat.map((j) => j.task_id)).toContain(t.id);
  });
});

describe('words that look like doubts but are not', () => {
  it('"return" as a noun is not a send-back, but "returned" is', () => {
    expect(chatVerdicts('#4 passes: a false mailer return now retries.').get(4)).toBe('pass');
    expect(chatVerdicts('#4 returned for one more test.').get(4)).toBe('follow_up');
  });
});
