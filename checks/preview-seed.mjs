// Hub job #14: the test hub gets synthetic rows and a setup code, and neither can
// reach the live hub. These run the real helpers from scripts/preview-db.mjs and
// read the real seed file. The seed is also applied twice to a D1 database built
// from the migrations, in test/preview-seed.test.ts.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig, previewTarget, newSetupCode, commands } from '../scripts/preview-db.mjs';

const root = new URL('../', import.meta.url);
const config = readConfig(readFileSync(new URL('wrangler.jsonc', root), 'utf8'));
const seedFile = readFileSync(new URL('seeds/preview-synthetic.sql', root), 'utf8');
// The rows only: the header comment explains what is absent, in words the checks look for.
const seed = seedFile.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
const live = config.d1_databases[0];

test('the target is the test database and namespace from the previews block', () => {
  const t = previewTarget(config);
  assert.equal(t.databaseId, config.previews.d1_databases[0].database_id);
  assert.notEqual(t.databaseId, live.database_id);
  assert.notEqual(t.kvId, config.kv_namespaces[0].id);
  assert.match(t.database, /test/);
});

test('a live id or name pasted into previews is refused, for the database and the namespace', () => {
  const copy = () => JSON.parse(JSON.stringify(config));
  const a = copy(); a.previews.d1_databases[0].database_id = live.database_id;
  assert.throws(() => previewTarget(a), /LIVE/);
  const b = copy(); b.previews.d1_databases[0].database_name = live.database_name;
  assert.throws(() => previewTarget(b), /LIVE/);
  const c = copy(); c.previews.kv_namespaces[0].id = config.kv_namespaces[0].id;
  assert.throws(() => previewTarget(c), /LIVE/);
  const d = copy(); delete d.previews;
  assert.throws(() => previewTarget(d), /no previews block/);
  const e = copy(); e.previews.d1_databases[0].database_name = 'driftline-scratch';
  assert.throws(() => previewTarget(e), /does not say "test"/);
});

test('every wrangler command names only the test resources', () => {
  const t = previewTarget(config);
  for (const action of ['seed', 'audit', 'oauth-reset']) {
    const text = commands(action, t).flat().join(' ');
    assert.ok(text.includes(t.database) || text.includes(t.kvId), action);
    assert.ok(!text.includes(live.database_name + ' ') && !text.includes(live.database_id), `${action} names live`);
    assert.ok(!text.includes(config.kv_namespaces[0].id), `${action} names live KV`);
  }
});

test('the audit stays inside D1\'s limit of five SELECTs per UNION', () => {
  const sql = commands('audit', previewTarget(config)).flat().join(' ');
  const unions = (sql.match(/\bUNION\b/gi) || []).length;
  assert.ok(unions <= 4, `audit joins ${unions + 1} SELECTs with UNION; D1 allows 5`);
  for (const col of ['plans_not_tst', 'snapshots_not_synthetic', 'owner_passphrase_set', 'setup_code_waiting']) {
    assert.ok(sql.includes(col), col);
  }
});

test('the setup code hash is what the hub compares against', () => {
  const { code, hash } = newSetupCode(Buffer.from('000102030405060708090a0b', 'hex'));
  assert.match(code, /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/);
  assert.equal(hash, createHash('sha256').update(code).digest('hex'));
  assert.notEqual(newSetupCode().code, newSetupCode().code);
});

test('the seed holds no secret, session or setup state, and nothing real', () => {
  assert.doesNotMatch(seed, /INTO\s+(settings|sessions|login_attempts|read_marks)\b/i);
  assert.doesNotMatch(seed, /setup_code_hash|owner_passphrase|token|password/i);
  // Millisecond timestamps are 13 digits starting 17; anything else that long could be an account number.
  assert.doesNotMatch(seed.replace(/\b17\d{11}\b/g, ''), /\b\d{8,}\b/, 'nothing shaped like an account number');
  // Plan symbols are quoted SQL strings; snapshot positions are JSON inside one.
  const symbols = [...seed.matchAll(/'(T[A-Z]{3,4})'|"symbol":"([^"]+)"/g)].map((m) => m[1] || m[2]);
  assert.ok(symbols.length >= 3 && symbols.every((s) => s.startsWith('TST')), symbols.join());
  assert.match(seed, /INSERT OR IGNORE INTO messages/);
  assert.doesNotMatch(seed.replace(/INSERT OR IGNORE/g, ''), /\bINSERT\b/, 'every insert must be idempotent');
  for (const m of seed.matchAll(/\('(?:system|agent|owner)', '[^']+', '[^']+', '([^']+)'/g)) assert.match(m[1], /SYNTHETIC/);
});

test('a dry run prints only test-database commands and issues no code', () => {
  const script = fileURLToPath(new URL('scripts/preview-db.mjs', root));
  for (const action of ['seed', 'setup-code', 'audit', 'oauth-reset']) {
    const out = spawnSync(process.execPath, [script, action, '--dry-run'], { encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    assert.ok(!out.stdout.includes(live.database_id) && !out.stdout.includes(`execute ${live.database_name} `), action);
    if (action === 'setup-code') assert.match(out.stdout, /not issued in a dry run/);
  }
});
