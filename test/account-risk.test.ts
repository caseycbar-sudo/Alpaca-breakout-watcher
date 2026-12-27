import { env as rawEnv } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { accountRisk, reportedClosed, DECISION_FRESH_MINUTES, type RiskSnapshot } from '../src/account-risk';
import * as db from '../src/db';
import type { Actor, Env } from '../src/util';

const env = rawEnv as unknown as Env;
const at = Date.parse('2026-12-28T15:00:00Z');
const mins = (n: number) => n * 60_000;
const flat = { observed_at: at, completeness: 'complete', cash: 0, buying_power: 0, day_change: 0, positions: [], open_orders: [] } satisfies RiskSnapshot;
const risk = (s: RiskSnapshot | null, closed = false, pending = false, warnings: { level: 'stop' | 'warn'; text: string }[] = [], limit = 20) => accountRisk(s, at, limit, warnings, closed, pending);
const actor: Actor = { kind: 'agent', id: 'grok', name: 'Grok', scopes: ['hub:read', 'hub:log', 'hub:snapshot'] };
const other: Actor = { ...actor, id: 'claude', name: 'Claude' };
const report = (fields = {}, who = actor) => db.postSnapshot(env, who, { source:'SYNTHETIC', ...flat, observed_at: at, ...fields });

describe('Job #40 decision-time account status', () => {
  it('requires all facts, even when a reporter marks the snapshot complete or warnings are empty', () => {
    for (const partial of [{ day_change: null }, { cash: null }, { buying_power: null }, { positions: null }, { open_orders: null }, { completeness: 'partial' }]) {
      expect(risk({ ...flat, ...partial }).state).toBe('risk_unverified');
    }
    expect(risk(flat, false, false, [], NaN).state).toBe('risk_unverified');
    expect(risk(null).state).toBe('risk_unverified');
    expect(risk(flat).label).toBe('No risk exception reported'); // zero is evidence, not missing
    expect(risk(flat).detail).toContain('Not a live account check or permission to trade');
  });
  it('uses original observation, the exact unrounded 5-minute threshold, and ET calendar date', () => {
    expect(DECISION_FRESH_MINUTES).toBe(5);
    expect(risk({ ...flat, observed_at: at - mins(5) }).state).toBe('no_exception_reported');
    expect(risk({ ...flat, observed_at: at - mins(5) - 1 }).state).toBe('refresh_required');
    for (const observed_at of [at + 1, NaN, Infinity, 0, at - mins(60)]) {
      expect(risk({ ...flat, observed_at }).state).toBe('refresh_required');
    }
    const midnight = Date.parse('2026-12-28T05:00:00Z');
    expect(accountRisk({ ...flat, observed_at: midnight - 1 }, midnight, 20, [], false, false).state).toBe('refresh_required');
  });
  it('gives a same-Eastern-date daily breach priority over omitted data, stale time and other stop flags', () => {
    const breached = { ...flat, day_change: -20, completeness: 'partial', cash:null, open_orders:null };
    expect(risk(breached, true, false, [{ level:'stop',text:'Other stop' }])).toMatchObject({ label:'Daily limit reached', historical:false, emphasis:'attention' });
    expect(risk({ ...breached, observed_at: at - mins(60) })).toMatchObject({ label:'Daily limit reached', historical:true, emphasis:'attention' });
    expect(risk({ ...breached, observed_at: at - mins(60) }).detail).toMatch(/Historical reading; refresh required/);
    expect(risk({ ...breached, observed_at: at + 1 })).toMatchObject({ state:'refresh_required', historical:false, emphasis:'attention' });
    expect(risk({ ...breached, observed_at: at + 1 }).detail).toMatch(/time is unknown or in the future/);
    const earlier = { observed_at: at - mins(1), day_change:-25, source:'SYNTHETIC', author_name:'Grok', same_connection:true };
    expect(accountRisk({ ...breached, observed_at:at + 1 }, at, 20, [], false, false, earlier)).toMatchObject({ state:'daily_limit_reached', historical:true });
  });
  it('reports a Friday loss on Monday as historical refresh required, using readable Eastern time', () => {
    const friday = Date.parse('2026-12-25T15:30:00Z');
    const breached = { ...flat, observed_at:friday, day_change:-25 };
    const result = risk(breached);
    expect(result).toMatchObject({ state:'refresh_required', label:'Refresh required', historical:true, emphasis:'attention' });
    expect(result.detail).toContain('$25.00');
    expect(result.detail).toContain('Fri Dec 25, 2026, 10:30 AM ET');
    expect(result.detail).toContain("not today's daily limit");
    expect(result.detail).not.toMatch(/2026-12-25T|No new orders today|Daily limit reached/);
    const withOtherStop = risk(breached, false, false, [{level:'stop',text:'Independent stop flag'}]);
    expect(withOtherStop.state).toBe('refresh_required');
    expect(withOtherStop.detail).toContain('Independent stop flag');
    expect(risk(flat).detail).toMatch(/Mon Dec 28, 2026, 10:00 AM ET/);
    expect(risk(flat).detail).not.toContain('2026-12-28T');
  });
  it('retains stop and warn state without replacing unverified risk with a count', () => {
    expect(risk({ ...flat, day_change:null }, false, false, [{level:'stop',text:'Borrowed power'}]).state).toBe('stop');
    expect(risk({ ...flat, day_change:null }, false, false, [{level:'warn',text:'Missing stop'}]).state).toBe('risk_unverified');
    expect(risk(flat, false, false, [{level:'warn',text:'Missing stop'}]).state).toBe('warnings_reported');
  });
  it('quiets stale or unknown daily status only when explicitly closed, flat and no plan pending', () => {
    const old = { ...flat, observed_at: at - mins(10) };
    expect(risk(old, true, false).emphasis).toBe('quiet');
    expect(risk({ ...flat, day_change:null }, true, false).emphasis).toBe('quiet');
    expect(risk(old, false, false).emphasis).toBe('attention');
    expect(risk(old, true, true).emphasis).toBe('attention');
    expect(risk({ ...old, positions:[{ symbol:'TST' }] }, true, false).emphasis).toBe('attention');
    expect(risk({ ...old, open_orders:[{ symbol:'TST' }] }, true, false).emphasis).toBe('attention');
    expect(risk({ ...old, positions:null }, true, false).emphasis).toBe('attention');
  });
  it('requires explicit unexpired watcher market-closed evidence, never an assumed weekend', () => {
    const clock = (seen:number, is_open:unknown, next_open?:string) => JSON.stringify({ radar:{ generated_at:new Date(seen).toISOString(), market:{ is_open, next_open } } });
    expect(reportedClosed(null, at)).toBe(false);
    expect(reportedClosed(clock(at, false), at)).toBe(true);
    expect(reportedClosed(clock(at - mins(6), false), at)).toBe(false);
    expect(reportedClosed(clock(at - mins(60), false, new Date(at + mins(5)).toISOString()), at)).toBe(true);
    expect(reportedClosed(clock(at - mins(1), false, new Date(at - 1).toISOString()), at)).toBe(false);
    expect(reportedClosed(clock(at + 1, false), at)).toBe(false);
    expect(reportedClosed(clock(at, null), at)).toBe(false);
    expect(reportedClosed(clock(at, true), at)).toBe(false);
  });
});

describe('canonical board risk status', () => {
  // Migrations give each test file an isolated Workers database, not each
  // individual test. Independent synthetic scenarios must not share a prior
  // breach or a watcher clock (which would rightly keep the warning loud).
  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM snapshots').run();
    await env.DB.prepare("DELETE FROM settings WHERE key = 'radar_latest'").run();
  });
  it('does not infer the unknown daily change from two snapshots, or collapse the 5-minute threshold into display age', async () => {
    // Use a relative time which postSnapshot accepts; decision as_of is injected.
    const seen = Date.now() - mins(8);
    await report({ observed_at: seen - 2, total_value: 100, day_change: 0 });
    await report({ observed_at: seen, total_value: 120, day_change: null });
    const latest = await db.buildBoard(env, seen + 1);
    expect(latest.snapshot?.day_change).toBeNull();
    expect(latest.snapshot?.daily_trigger_reached).toBeNull();
    expect(latest.exceptions).toEqual([]);
    expect(latest.risk_status.state).toBe('risk_unverified');
    const old = await db.buildBoard(env, seen + mins(6));
    expect(old.snapshot?.stale).toBe(false);
    expect(old.risk_status.state).toBe('refresh_required');
  });
  it('keeps earlier same-day reported breach historical across partial and different-source reports', async () => {
    const seen = Date.now() - mins(2);
    await report({ observed_at: seen, day_change: -25, cash:null, positions:null, open_orders:null });
    let board = await db.buildBoard(env, seen + 1);
    expect(board.risk_status).toMatchObject({ state:'daily_limit_reached', historical:false });
    expect(board.exceptions.some(e => e.text.includes('$25.00') && e.text.includes('$20'))).toBe(true);
    await report({ observed_at: seen + 2, day_change:null });
    board = await db.buildBoard(env, seen + 3);
    expect(board.snapshot?.day_change).toBeNull();
    expect(board.risk_status).toMatchObject({ state:'daily_limit_reached', historical:true });
    await report({ observed_at: seen + 4, day_change:5 });
    board = await db.buildBoard(env, seen + 5);
    expect(board.snapshot?.day_change).toBe(5);
    expect(board.risk_status).toMatchObject({ state:'daily_limit_reached', historical:true });
    expect(board.risk_status.detail).toMatch(/latest report did not reach the limit/);
    await report({ observed_at: seen + 6, day_change:0 }, other);
    board = await db.buildBoard(env, seen + 7);
    expect(board.snapshot?.day_change).toBe(0);
    expect(board.risk_status.detail).toMatch(/account match is unverified/);
    const nextDay = await db.buildBoard(env, seen + 26 * 60 * 60_000);
    expect(nextDay.risk_status.state).toBe('refresh_required');
    expect(nextDay.snapshot?.day_change).toBe(0);
  });
  it('does not carry a previous Eastern date’s daily stop into a Monday board, or hide separate stop flags', async () => {
    const friday = Date.parse('2026-12-25T15:30:00Z');
    await report({ observed_at: friday, day_change:-25 });
    const sameDay = await db.buildBoard(env, friday + mins(60));
    expect(sameDay.risk_status).toMatchObject({ state:'daily_limit_reached', historical:true });
    expect(sameDay.exceptions.some(e => e.level === 'stop' && e.text.includes('No new orders today'))).toBe(true);
    let board = await db.buildBoard(env, at);
    expect(board.risk_status).toMatchObject({ state:'refresh_required', historical:true });
    expect(board.risk_status.detail).toContain('Fri Dec 25, 2026, 10:30 AM ET');
    expect(board.snapshot?.daily_trigger_reached).toBe(true); // preserved raw observed evidence
    expect(board.exceptions.some(e => e.level === 'warn' && e.text.includes('Previous-date breach'))).toBe(true);
    expect(board.exceptions.some(e => e.level === 'stop' || e.text.includes('No new orders today'))).toBe(false);
    await report({ observed_at:friday + 1, day_change:-25, cash:10, buying_power:20 });
    board = await db.buildBoard(env, at);
    expect(board.risk_status.state).toBe('refresh_required');
    expect(board.risk_status.detail).toContain('Buying power is higher than cash');
    expect(board.exceptions.some(e => e.level === 'stop' && e.text.includes('Buying power is higher than cash'))).toBe(true);
  });
  it('uses the stored closure and pending recorded plans before quieting a stale flat snapshot', async () => {
    const seen = Date.now() - mins(8);
    await report({ observed_at: seen });
    await db.setSetting(env, 'radar_latest', JSON.stringify({ radar:{ generated_at:new Date(seen).toISOString(), market:{ is_open:false, next_open:new Date(seen + mins(60)).toISOString() } } }));
    expect((await db.buildBoard(env, seen + mins(6))).risk_status.emphasis).toBe('quiet');
    await db.savePlan(env, actor, { symbol:'TST', what_we_see:'SYNTHETIC', entry_price:10, stop_price:9, target_price:12, size_dollars:20 });
    expect((await db.buildBoard(env, seen + mins(6))).risk_status.emphasis).toBe('attention');
  });
});
