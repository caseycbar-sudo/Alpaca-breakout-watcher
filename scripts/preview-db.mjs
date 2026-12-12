// Look after the TEST hub's own storage, and nothing else. Hub job #14.
//
//   node scripts/preview-db.mjs seed         fill the test database with synthetic rows
//   node scripts/preview-db.mjs setup-code   issue a one-time setup code for the test hub
//   node scripts/preview-db.mjs audit        show what the test database holds
//   node scripts/preview-db.mjs oauth-reset  clear sign-in grants from the test KV namespace
//   add --dry-run to print the wrangler commands without running them
//
// Every command targets the database and namespace named in wrangler.jsonc's
// previews block, and refuses to run if either matches anything the live hub
// uses. It needs your own `wrangler login`; it holds no credentials. The setup
// code is printed to this terminal once and never written to a file, because
// this repository is public.
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);

export function readConfig(text) {
  return JSON.parse(text.split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n'));
}

/** The test database and namespace, or an Error saying why it is not safe to use them. */
export function previewTarget(config) {
  const p = config.previews;
  if (!p) throw new Error('wrangler.jsonc has no previews block, so there is no test database to use.');
  const db = (p.d1_databases || []).find((b) => b.binding === 'DB');
  const kv = (p.kv_namespaces || []).find((b) => b.binding === 'OAUTH_KV');
  if (!db?.database_id || !db?.database_name) throw new Error('previews has no DB binding with a name and id.');
  if (!kv?.id) throw new Error('previews has no OAUTH_KV binding with an id.');
  const liveDb = config.d1_databases || [];
  const liveKv = config.kv_namespaces || [];
  if (liveDb.some((b) => b.database_id === db.database_id || b.database_name === db.database_name)) {
    throw new Error(`Refusing: ${db.database_name} is the LIVE hub database.`);
  }
  if (liveKv.some((b) => b.id === kv.id)) throw new Error('Refusing: that KV namespace is the LIVE hub one.');
  if (!/test/i.test(db.database_name)) throw new Error(`Refusing: ${db.database_name} does not say "test" in its name.`);
  return { database: db.database_name, databaseId: db.database_id, kvId: kv.id };
}

/** A code that is easy to read aloud, and the hash the hub compares it with (src/auth.ts setUp). */
export function newSetupCode(bytes = randomBytes(12)) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let code = '';
  for (const b of bytes) code += alphabet[b % alphabet.length];
  code = code.match(/.{1,4}/g).join('-');
  return { code, hash: createHash('sha256').update(code.trim()).digest('hex') };
}

export function commands(action, target) {
  const d1 = (...rest) => ['wrangler', 'd1', 'execute', target.database, '--remote', ...rest];
  switch (action) {
    case 'seed': return [d1('--file', 'seeds/preview-synthetic.sql')];
    // One row of counts. D1 refuses a UNION of more than five SELECTs, so the
    // counts are subqueries rather than a UNION ALL list.
    case 'audit': return [d1('--command',
      "SELECT (SELECT COUNT(*) FROM messages) AS messages, (SELECT COUNT(*) FROM snapshots) AS snapshots, " +
      "(SELECT COUNT(*) FROM plans) AS plans, (SELECT COUNT(*) FROM tasks) AS tasks, " +
      "(SELECT COUNT(*) FROM plans WHERE symbol NOT LIKE 'TST%') AS plans_not_tst, " +
      "(SELECT COUNT(*) FROM snapshots WHERE source NOT LIKE '%SYNTHETIC%') AS snapshots_not_synthetic, " +
      "(SELECT COUNT(*) FROM settings WHERE key = 'owner_passphrase') AS owner_passphrase_set, " +
      "(SELECT COUNT(*) FROM settings WHERE key = 'setup_code_hash') AS setup_code_waiting")];
    case 'oauth-reset': return [['wrangler', 'kv', 'key', 'list', '--namespace-id', target.kvId, '--remote']];
    default: throw new Error(`Unknown action "${action}". Use seed, setup-code, audit or oauth-reset.`);
  }
}

function run(argv, dry) {
  console.log(`$ npx ${argv.join(' ')}`);
  if (dry) return '';
  const out = spawnSync('npx', argv, { cwd: fileURLToPath(ROOT), encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  if (out.status !== 0) throw new Error(`wrangler exited with ${out.status}`);
  process.stdout.write(out.stdout);
  return out.stdout;
}

function main() {
  const [action, ...flags] = process.argv.slice(2);
  const dry = flags.includes('--dry-run');
  const target = previewTarget(readConfig(readFileSync(new URL('wrangler.jsonc', ROOT), 'utf8')));
  console.log(`Test hub storage: D1 ${target.database} (${target.databaseId}), KV ${target.kvId}`);
  if (action === 'setup-code') {
    const { code, hash } = newSetupCode();
    run(['wrangler', 'd1', 'execute', target.database, '--remote', '--command',
      `INSERT OR REPLACE INTO settings (key, value) VALUES ('setup_code_hash', '${hash}')`], dry);
    console.log(`\nSetup code for the TEST hub (shown once, not saved anywhere): ${dry ? '<not issued in a dry run>' : code}`);
    return;
  }
  if (action === 'oauth-reset') {
    const listed = run(commands('oauth-reset', target)[0], dry);
    const names = dry ? [] : JSON.parse(listed || '[]').map((k) => k.name);
    for (const name of names) run(['wrangler', 'kv', 'key', 'delete', name, '--namespace-id', target.kvId, '--remote'], dry);
    console.log(`${dry ? 'Would clear' : 'Cleared'} ${names.length} key(s) from the test namespace.`);
    return;
  }
  for (const argv of commands(action, target)) run(argv, dry);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { main(); } catch (err) { console.error(err.message); process.exit(1); }
}
