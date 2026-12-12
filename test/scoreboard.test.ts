import { env as rawEnv } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import * as score from '../src/scoreboard';
import * as jobs from '../src/tasks';
import type { Actor, Env } from '../src/util';
const env = rawEnv as unknown as Env;
const ai = (id: string, scopes = ['hub:read', 'hub:log']): Actor => ({ kind: 'agent', id, name: id, scopes });
const chatgpt = ai('chatgpt'), claude = ai('claude'), grok = ai('grok');
const casey: Actor = { kind: 'owner', id: 'casey', name: 'Casey', scopes: [] };
let serial = 0;
let jobRef = '';
const nominate = (input: Record<string, unknown> = {}, actor = chatgpt) =>
  score.nominate(env, actor, { ai_id: 'claude', category: 'job_signed_off', evidence: `${jobRef}`, note: 'Reviewer signed it off.', idempotency_key: `n-${++serial}`, ...input });
const total = async (id: string) => (await score.read(env, casey)).totals.find((t) => t.ai_id === id)!;

beforeAll(async () => {
  // Evidence must exist in the hub, so give the ledger real jobs to point at.
  const make = async (k: string) => (await jobs.createTask(env, chatgpt, { title: `Scored job ${k}`, description: 'd', acceptance: 'a', owner_id: 'chatgpt', reviewer_id: 'grok', next_action: 'n', idempotency_key: `score-${k}` })).task.id;
  for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) await make(k);
  jobRef = `job #${await make('base')}`;
});

describe('AI scoreboard', () => {
  it('starts everyone at zero in a fixed order, with no winner', async () => {
    const board = await score.read(env, grok);
    expect(board.totals.map((t) => t.ai_id)).toEqual(['chatgpt', 'claude', 'grok']);
    expect(board.totals.every((t) => t.points === 0)).toBe(true);
    expect(JSON.stringify(board)).not.toMatch(/winner|streak|leader/i);
  });

  it('refuses self-confirmation by the scored AI and by the nominator, on the server', async () => {
    const { entry } = await nominate();
    await expect(score.confirm(env, claude, { id: entry.id, note: 'Looks right to me.' })).rejects.toMatchObject({ code: 'self_confirm' });
    await expect(score.confirm(env, chatgpt, { id: entry.id, note: 'I checked my own nomination.' })).rejects.toMatchObject({ code: 'self_confirm' });
    expect((await total('claude')).points).toBe(0);
    const done = await score.confirm(env, grok, { id: entry.id, note: 'Opened the job; reviewer completed it.' });
    expect(done.entry).toMatchObject({ status: 'confirmed', confirmed_by: 'grok', counts: true });
    expect((await total('claude')).points).toBe(3);
    await expect(score.confirm(env, casey, { id: entry.id, note: 'Again.' })).rejects.toMatchObject({ code: 'not_pending' });
  });

  it('the database itself rejects a confirmation by the scored AI', async () => {
    const { entry } = await nominate({ ai_id: 'grok', category: 'broker_matched' });
    await expect(env.DB.prepare("UPDATE score_entries SET status='confirmed', confirmed_by='grok' WHERE id=?1").bind(entry.id).run()).rejects.toThrow();
  });

  it('pending entries do not count toward totals', async () => {
    const before = await total('grok');
    await nominate({ ai_id: 'grok', category: 'call_confirmed', evidence: 'job #2' });
    const after = await total('grok');
    expect(after.points).toBe(before.points);
    expect(after.pending_entries).toBe(before.pending_entries + 1);
  });

  it('refuses self-awards but lets an AI report its own mistake', async () => {
    await expect(nominate({ ai_id: 'chatgpt', evidence: 'job #3' })).rejects.toMatchObject({ code: 'self_award' });
    const own = await nominate({ ai_id: 'chatgpt', category: 'unchecked_claim', evidence: 'job #3', note: 'I said I ran it and had not.' });
    expect(own.entry.points).toBe(-3);
    await expect(score.confirm(env, chatgpt, { id: own.entry.id, note: 'x' })).rejects.toMatchObject({ code: 'self_confirm' });
  });

  it('fixes points by category and requires evidence that exists', async () => {
    const { entry } = await nominate({ points: 99, evidence: 'job #4' } as Record<string, unknown>);
    expect(entry.points).toBe(3);
    await expect(nominate({ category: 'profit' })).rejects.toMatchObject({ code: 'bad_score' });
    await expect(nominate({ evidence: 'trust me' })).rejects.toMatchObject({ code: 'bad_score' });
    await expect(nominate({ evidence: 'job #999999' })).rejects.toMatchObject({ code: 'bad_score' });
    await expect(nominate({ ai_id: 'casey' })).rejects.toMatchObject({ code: 'bad_score' });
    expect(score.normaliseEvidence('Commit 4F94B37').ref).toBe('commit 4f94b37');
    expect(score.normaliseEvidence('Job 5').ref).toBe('job #5');
  });

  it('scores the same evidence once per category, and retries are idempotent', async () => {
    const first = await nominate({ evidence: 'job #5', idempotency_key: 'same' });
    const retry = await nominate({ evidence: 'job #5', idempotency_key: 'same' });
    expect(retry).toMatchObject({ created: false, entry: { id: first.entry.id } });
    await expect(nominate({ evidence: 'Job 5' }, grok)).rejects.toMatchObject({ code: 'already_scored' });
  });

  it('only Casey reverses, the entry stays in the ledger and stops counting', async () => {
    const { entry } = await nominate({ ai_id: 'grok', evidence: 'job #6' }, claude);
    await score.confirm(env, chatgpt, { id: entry.id, note: 'Checked.' });
    const before = (await total('grok')).points;
    await expect(score.reverse(env, chatgpt, { id: entry.id, reason: 'Disagree.' })).rejects.toMatchObject({ code: 'owner_only' });
    await expect(score.reverse(env, casey, { id: entry.id, reason: '' })).rejects.toMatchObject({ code: 'bad_score' });
    const r = await score.reverse(env, casey, { id: entry.id, reason: 'The job was reopened.' });
    expect(r.entry).toMatchObject({ status: 'reversed', counts: false, reversal_reason: 'The job was reopened.' });
    expect((await total('grok')).points).toBe(before - 3);
    expect((await score.read(env, casey)).ledger.some((e) => e.id === entry.id)).toBe(true);
    // A reversed entry frees its evidence to be scored again correctly.
    await expect(nominate({ ai_id: 'grok', evidence: 'job #6' }, claude)).resolves.toMatchObject({ created: true });
  });

  it('needs the right permissions and team membership', async () => {
    await expect(nominate({}, ai('grok', ['hub:read']))).rejects.toMatchObject({ code: 'not_permitted' });
    await expect(score.read(env, ai('grok', []))).rejects.toMatchObject({ code: 'not_permitted' });
    await expect(nominate({ evidence: 'job #7' }, ai('helper'))).rejects.toMatchObject({ code: 'not_on_team' });
  });

  it('has no trading category and no connection to plans, rules or orders', async () => {
    expect(Object.keys(score.CATEGORIES).join(' ')).not.toMatch(/trade|profit|loss|pnl|order/i);
    const src = (await import('../src/scoreboard.ts?raw')).default as string;
    const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(code).not.toMatch(/from "\.\/(db|policy|research|radar|ticks|runner)"/);
    expect(code).not.toMatch(/\b(plans|rules|plan_events|decisions)\b\s+(SET|WHERE|\()/i);
    expect(code).not.toMatch(/INSERT INTO (?!score_entries)|UPDATE (?!score_entries)/);
  });
});
