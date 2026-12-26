import { env as rawEnv } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as db from '../src/db';
import * as research from '../src/research';
import type { Env } from '../src/util';
const env = rawEnv as unknown as Env;
const generated = Date.parse('2026-11-01T00:00:00Z');
const DAY = 86_400_000;
const lab = { generated_at: new Date(generated).toISOString(), summary: { learning: { trades: 10, avg_r: -0.2 }, validated: false } };
const originalFetch = globalThis.fetch;
beforeEach(async () => { await db.setSetting(env, 'research_summary', ''); });
afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks(); });
describe('cached research age', () => {
  it('updates age and stale status even inside the hourly cache window', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(generated + 15 * DAY - 300_000);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(lab))) as typeof fetch;
    const first = await research.getResearch(env, { refresh: true });
    expect(first.summary).toMatchObject({ age_days: 14, stale: false });
    const readsBeforeCache = vi.mocked(globalThis.fetch).mock.calls.length;
    expect(readsBeforeCache).toBeGreaterThan(0);
    clock.mockReturnValue(generated + 15 * DAY + 300_000);
    const cached = await research.getResearch(env);
    expect(cached.from_cache).toBe(true);
    expect(cached.fetched_at).toBe(first.fetched_at);
    expect(cached.summary).toMatchObject({ age_days: 15, stale: true });
    expect(globalThis.fetch).toHaveBeenCalledTimes(readsBeforeCache);
  });
  it('retains findings and their original read time but ages them during a prolonged source outage', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(generated);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(lab))) as typeof fetch;
    const first = await research.getResearch(env, { refresh: true });
    clock.mockReturnValue(generated + 20 * DAY);
    globalThis.fetch = vi.fn(async () => new Response('offline', { status: 503 })) as typeof fetch;
    const fallback = await research.getResearch(env, { refresh: true });
    expect(fallback.from_cache).toBe(true);
    expect(fallback.fetched_at).toBe(first.fetched_at);
    expect(fallback.problem).toContain('503');
    expect(fallback.summary).toMatchObject({ age_days: 20, stale: true, every_signal: { trades: 10 } });
  });
  it('does not display a negative age when the source clock is slightly ahead', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(generated - 60_000);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(lab))) as typeof fetch;
    const first = await research.getResearch(env, { refresh: true });
    const cached = await research.getResearch(env);
    expect(first.summary?.age_days).toBe(0);
    expect(cached.summary?.age_days).toBe(0);
  });
  it('reports missing cached findings as unavailable to agents', async () => {
    const clock = Date.now();
    await db.setSetting(env, 'research_summary', JSON.stringify({ fetched_at: clock }));
    globalThis.fetch = vi.fn(async () => { throw new Error('cache should be used'); }) as typeof fetch;
    await expect(research.forAgent(env, { kind: 'agent', id: 'chatgpt', name: 'ChatGPT', scopes: ['hub:read'] }))
      .rejects.toMatchObject({ code: 'lab_unavailable' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

});

describe('publication and refresh status', () => {
  it('persists a failed refresh inside a fresh cache and survives an immediate normal read', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(generated + 10_000);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(lab))) as typeof fetch;
    const saved = await research.getResearch(env, { refresh: true });
    clock.mockReturnValue(generated + 20_000);
    globalThis.fetch = vi.fn(async () => new Response('offline', { status: 503 })) as typeof fetch;
    const failed = await research.getResearch(env, { refresh: true });
    expect(failed.fetched_at).toBe(saved.fetched_at);
    expect(failed.attempted_at).toBe(generated + 20_000);
    expect(failed.problem).toContain('503');
    const calls = vi.mocked(globalThis.fetch).mock.calls.length;
    const normal = await research.getResearch(env);
    expect(normal.problem).toBe(failed.problem);
    expect(research.researchView(normal)).toMatchObject({ read_at: saved.fetched_at, last_attempt_at: generated + 20_000, problem: failed.problem });
    expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(calls);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(lab))) as typeof fetch;
    clock.mockReturnValue(generated + 30_000);
    expect(await research.getResearch(env, { refresh: true })).not.toHaveProperty('problem');
  });

  it('keeps a newer cached publication when the fallback reports an older one', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(generated + 2 * DAY);
    const newer = { ...lab, generated_at: new Date(generated + DAY).toISOString() };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(newer))) as typeof fetch;
    const saved = await research.getResearch(env, { refresh: true });
    clock.mockReturnValue(generated + 2 * DAY + 5000);
    globalThis.fetch = vi.fn(async (url: string) => url === research.LAB_URL ? new Response('offline', { status: 503 }) : new Response(JSON.stringify(lab))) as unknown as typeof fetch;
    const refused = await research.getResearch(env, { refresh: true });
    expect(refused.summary?.generated_at).toBe(newer.generated_at);
    expect(refused.fetched_at).toBe(saved.fetched_at);
    expect(refused.problem).toContain('older');
    expect((await research.getResearch(env)).problem).toContain('older');
  });

  it('reports a fresh publication with its actual window separately from slow-lab observations', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(generated + 2 * DAY);
    const current = { ...lab, generated_at: new Date(generated + DAY).toISOString(), window: { start: '2026-09-01', end: '2026-10-30', trading_days: 42 } };
    const signal = { generated_at: current.generated_at, sleeves: [{ symbol: 'QQQ', length: 200, as_of: '2026-10-29', signal: 'CASH' }] };
    globalThis.fetch = vi.fn(async (url: string) => new Response(JSON.stringify(url === research.SWING_SIGNAL_URL ? signal : current))) as unknown as typeof fetch;
    const read = await research.getResearch(env, { refresh: true });
    expect(research.researchView(read)).toMatchObject({
      generated_at: current.generated_at, window: current.window,
      read_at: generated + 2 * DAY, last_attempt_at: generated + 2 * DAY,
      swing: { signals: { sleeves: [{ symbol: 'QQQ', as_of: '2026-10-29' }] } },
    });
  });
});

it('compare-and-set prevents a concurrent read from overwriting a changed row', async () => {
  await db.setSetting(env, 'research_summary', 'old');
  expect(await db.replaceSettingIfUnchanged(env, 'research_summary', 'old', 'new')).toBe(true);
  expect(await db.replaceSettingIfUnchanged(env, 'research_summary', 'old', 'stale')).toBe(false);
  expect(await db.getSetting(env, 'research_summary')).toBe('new');
});
