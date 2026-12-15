# The test hub (job #14)

Every pull request gets its own **Preview** of the hub at its own address, with a red
TEST banner. Previews use their own storage, never the live hub's:

| | Live hub | Test hub |
|---|---|---|
| D1 database | `driftline-trading-hub` | `driftline-trading-hub-test` |
| KV namespace | `fb0359bc…` | `4c9c1985…` |

`checks/preview-isolation.mjs` fails the build if a live ID ever appears in the
previews block. A preview also drops the watcher token and wake keys
(`previewEnv` in `src/index.ts`) and never runs the timer.

## Looking after the test hub

These commands run from your own computer, after `npx wrangler login`. Each one
targets only the test database and namespace and refuses to run if they match
anything the live hub uses. Add `--dry-run` to see the commands without running them.

```sh
node scripts/preview-db.mjs seed         # synthetic rows: TST tickers, SYNTHETIC text, safe to repeat
node scripts/preview-db.mjs setup-code   # one-time setup code, printed once and not saved
node scripts/preview-db.mjs audit        # row counts, and checks that nothing real is in there
node scripts/preview-db.mjs oauth-reset  # clear sign-in grants from the test namespace
```

The setup code is never written to a file because this repository is public.
Anyone with a preview link can open the setup page, and until the code is used it
is the only thing guarding the test hub. Put Cloudflare Access in front of preview
URLs if that matters.

The seed holds no passphrase, session, setup code, token or account number.
`checks/preview-seed.mjs` and `test/preview-seed.test.ts` check that, and check that
loading it twice changes nothing.
