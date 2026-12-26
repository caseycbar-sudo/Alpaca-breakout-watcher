// The test hub is a separate Worker. These keep it pointed away from the live one.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const read = (name) => JSON.parse(
  readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
    .split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n'),
);
const ALLOWED = ['name', 'main', 'compatibility_date', 'compatibility_flags', 'workers_dev', 'preview_urls',
  'observability', 'vars', 'ai', 'assets', 'd1_databases', 'kv_namespaces'];

/** Everything wrong with the test hub's config, as plain sentences. Empty means fine. */
export function testHubProblems(live, hub) {
  const out = [];
  if (!hub.name || hub.name === live.name) out.push('it would deploy over the live hub');
  for (const key of Object.keys(hub)) if (!ALLOWED.includes(key)) out.push(`${key} is not allowed on the test hub`);
  if (JSON.stringify(hub.vars) !== '{"HUB_ENV":"preview"}') out.push('vars must be exactly HUB_ENV = preview');
  if (hub.preview_urls !== false) out.push('preview_urls must be off');
  const liveDb = new Set((live.d1_databases ?? []).flatMap((b) => [b.database_id, b.database_name]));
  const liveKv = new Set((live.kv_namespaces ?? []).map((b) => b.id));
  if ((hub.d1_databases ?? []).map((b) => b.binding).join() !== 'DB') out.push('it must bind exactly one database, DB');
  if ((hub.kv_namespaces ?? []).map((b) => b.binding).join() !== 'OAUTH_KV') out.push('it must bind exactly one namespace, OAUTH_KV');
  for (const b of hub.d1_databases ?? []) if (!b.database_id || liveDb.has(b.database_id) || liveDb.has(b.database_name)) out.push("it uses the live hub's database");
  for (const b of hub.kv_namespaces ?? []) if (!b.id || liveKv.has(b.id)) out.push("it uses the live hub's sign-in store");
  return out;
}

const live = read('wrangler.jsonc'), hub = read('wrangler.test.jsonc');

test('the test hub in this repo is kept apart from the live hub', () => {
  assert.deepEqual(testHubProblems(live, hub), []);
});
test('it uses the same test storage as pull request previews', () => {
  assert.equal(hub.d1_databases[0].database_id, live.previews.d1_databases[0].database_id);
  assert.equal(hub.kv_namespaces[0].id, live.previews.kv_namespaces[0].id);
});
test('the live hub keeps version addresses off, because they run on live data', () => {
  assert.equal(live.preview_urls, false);
});
test('configs that would touch the live hub are caught', () => {
  const bad = (change) => testHubProblems(live, { ...hub, ...change });
  assert.ok(bad({ name: live.name }).includes('it would deploy over the live hub'));
  assert.ok(bad({ d1_databases: [{ ...live.d1_databases[0] }] }).includes("it uses the live hub's database"));
  assert.ok(bad({ d1_databases: [...hub.d1_databases, { ...live.d1_databases[0], binding: 'TWO' }] }).length >= 2);
  assert.ok(bad({ kv_namespaces: [{ ...live.kv_namespaces[0] }] }).includes("it uses the live hub's sign-in store"));
  assert.ok(bad({ triggers: { crons: ['* * * * *'] } }).includes('triggers is not allowed on the test hub'));
  assert.ok(bad({ keep_vars: true }).includes('keep_vars is not allowed on the test hub'));
  assert.ok(bad({ vars: {} }).length === 1);
});
