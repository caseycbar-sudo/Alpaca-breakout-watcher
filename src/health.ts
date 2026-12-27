// "Is everything working?" The two checks the page cannot make for itself: does
// the scanner still run, and does the hub's own market-price key still work.
//
// On Dec 26 Alpaca began refusing the scanner's key and nothing said so. A check
// here is "ok" only after a real answer came back. No answer is "unknown", never ok.
// Read-only: it reads run results from GitHub and one SPY price from Alpaca.
import type { Env } from "./util";
import { getSetting, setSetting, replaceSettingIfUnchanged, systemMessage } from "./db";
import { RUNNER_SETTING } from "./runner";

const KEY = "health_latest";
const FRESH_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;
const MAX_LOG = 5_000_000;
const API = "https://api.github.com/repos/caseycbar-sudo/driftline-watcher";
const RUNS_PAGE = "https://github.com/caseycbar-sudo/driftline-watcher/actions/workflows/scan.yml";
const SECRETS_PAGE = "https://github.com/caseycbar-sudo/driftline-watcher/settings/secrets/actions";
const PRICE = "https://data.alpaca.markets/v2/stocks/trades/latest?symbols=SPY&feed=iex";
const SCAN_EVENTS = ["push", "schedule", "workflow_dispatch"]; // a pull request only runs tests

export interface Check {
  id: "scanner" | "chart_key";
  state: "ok" | "problem" | "unknown";
  /** What kind of trouble, so the same trouble is announced once. "" when there is none. */
  code: string;
  text: string;
  /** When the trouble began, or when the hub first noticed it. */
  since: string | null;
  fix: string;
  link: string;
  run_id?: number;
}
export interface Health { checked_at: string; checks: Check[] }

const ISO = (ms: number) => new Date(ms).toISOString();
const make = (id: Check["id"], state: Check["state"], code: string, text: string, fix = "", link = "", since: string | null = null): Check =>
  ({ id, state, code, text, fix, link, since });

const gitHeaders = (env: Env) => ({
  Authorization: `Bearer ${env.GITHUB_RUN_TOKEN}`, Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "driftline-hub",
});
const soon = () => AbortSignal.timeout(TIMEOUT_MS);

/** Did Alpaca refuse the key in this failed run? null when the log could not be read. */
async function keyRefused(env: Env, runId: number, fetcher: typeof fetch): Promise<boolean | null> {
  try {
    const jobs = await fetcher(`${API}/actions/runs/${runId}/jobs`, { headers: gitHeaders(env), signal: soon() });
    if (!jobs.ok) return null;
    const failed = ((await jobs.json()) as any).jobs?.find((j: any) => j.conclusion === "failure");
    if (!Number.isSafeInteger(failed?.id)) return null;
    // GitHub answers with a redirect to a file store. The key must not follow it there.
    const hop = await fetcher(`${API}/actions/jobs/${failed.id}/logs`, { headers: gitHeaders(env), redirect: "manual", signal: soon() });
    const where = hop.headers.get("location");
    if (!where?.startsWith("https://")) return null;
    const log = await fetcher(where, { signal: soon() });
    if (!log.ok || Number(log.headers.get("content-length") ?? 0) > MAX_LOG) return null;
    // Only this yes or no is kept. The log itself is never stored or shown.
    return /\b40[13] Client Error[^\n]*alpaca\.markets/.test(await log.text());
  } catch {
    return null;
  }
}

export async function checkScanner(env: Env, before: Check | undefined, fetcher: typeof fetch = fetch): Promise<Check> {
  const say = (state: Check["state"], code: string, text: string, fix = "", link = "", since: string | null = null) =>
    make("scanner", state, code, text, fix, link, since);
  if (!env.GITHUB_RUN_TOKEN) return say("unknown", "", "The hub has no GitHub key, so it can't see the scanner's runs.");
  let runs: any[];
  try {
    const res = await fetcher(`${API}/actions/workflows/scan.yml/runs?branch=main&status=completed&per_page=20`, { headers: gitHeaders(env), signal: soon() });
    if (!res.ok) return say("unknown", "", `GitHub answered ${res.status}, so the scanner could not be checked.`);
    runs = ((await res.json()) as any).workflow_runs;
    if (!Array.isArray(runs)) throw new Error("unexpected reply");
  } catch {
    return say("unknown", "", "GitHub could not be reached, so the scanner could not be checked.");
  }
  // A canceled run says nothing about whether the scanner works.
  const real = runs.filter((r) => SCAN_EVENTS.includes(r?.event) && ["success", "failure", "timed_out", "startup_failure"].includes(r.conclusion));
  const last = real[0];
  if (!last) return say("unknown", "", "No finished scanner run was found.");

  let starter: any = null;
  try { starter = JSON.parse((await getSetting(env, RUNNER_SETTING)) ?? "null"); } catch { /* unreadable is not proof of trouble */ }
  if (starter?.ok === false && starter.at > Date.parse(last.created_at)) {
    return say("problem", "not_started", "The hub could not start the last scan.", "Ask an AI to look at the hub's GitHub key.", RUNS_PAGE, ISO(starter.at));
  }
  if (last.conclusion === "success") return { ...say("ok", "", "The last scanner run passed."), since: last.updated_at, run_id: last.id };

  let first = last;
  for (const r of real) { if (r.conclusion === "success") break; first = r; }
  // The reason for a failed run does not change, so its log is read once.
  const known = before && before.run_id === last.id && before.code && before.code !== "failed_unread" ? before.code : null;
  const refused = known ? known === "key_refused" : await keyRefused(env, last.id, fetcher);
  const link = typeof last.html_url === "string" && last.html_url.startsWith("https://github.com/") ? last.html_url : RUNS_PAGE;
  const check = refused
    ? say("problem", "key_refused", "Alpaca refused the scanner's key, so scans can't run.",
        "Put a working Alpaca paper key in the scanner's GitHub settings, under ALPACA_API_KEY and ALPACA_SECRET_KEY.", SECRETS_PAGE, first.created_at)
    : say("problem", refused === null ? "failed_unread" : "failed", "The last scanner run failed.", "Ask an AI to read the run and say what broke.", link, first.created_at);
  return { ...check, run_id: last.id };
}

export async function checkChartKey(env: Env, fetcher: typeof fetch = fetch): Promise<Check> {
  const say = (state: Check["state"], code: string, text: string, fix = "") =>
    make("chart_key", state, code, text, fix, fix ? "https://dash.cloudflare.com/" : "");
  const fix = "In Cloudflare, open alpaca-breakout-watcher, then Settings, and set ALPACA_KEY_ID and ALPACA_SECRET_KEY to a working paper key.";
  if (!env.ALPACA_KEY_ID || !env.ALPACA_SECRET_KEY) return say("problem", "key_missing", "The hub has no key for market prices, so charts are empty.", fix);
  try {
    const res = await fetcher(PRICE, { headers: { "APCA-API-KEY-ID": env.ALPACA_KEY_ID, "APCA-API-SECRET-KEY": env.ALPACA_SECRET_KEY, "User-Agent": "driftline-hub" }, signal: soon() });
    if (res.status === 401 || res.status === 403) return say("problem", "key_refused", "Alpaca refused the hub's price key, so charts can't update.", fix);
    if (!res.ok) return say("unknown", "", `Alpaca answered ${res.status}, so the price key could not be checked.`);
    const price = ((await res.json()) as any)?.trades?.SPY?.p;
    return Number.isFinite(price) && price > 0 ? say("ok", "", "Alpaca answered with a price.") : say("unknown", "", "Alpaca answered without a price.");
  } catch {
    return say("unknown", "", "Alpaca could not be reached, so the price key could not be checked.");
  }
}

const NAMES: Record<Check["id"], string> = { scanner: "The scanner", chart_key: "Chart prices" };

/** Say it once in the chat when something breaks, and once when it works again. */
async function announce(env: Env, check: Check): Promise<void> {
  if (check.state === "unknown") return; // could not look: neither broken nor fixed
  const key = `health_said_${check.id}`;
  const said = await getSetting(env, key);
  // Not being able to read why a run failed is the same trouble as knowing it failed.
  const now = check.state === "ok" ? "ok" : check.code === "failed_unread" ? "failed" : check.code;
  if (said === now) return;
  // The timer and an open page can both get here. Only the one that records it speaks.
  if (!(await replaceSettingIfUnchanged(env, key, said, now))) return;
  if (now !== "ok") await systemMessage(env, `**Something stopped working.** ${check.text} ${check.fix} ${check.link}`.trim());
  else if (said !== null) await systemMessage(env, `**${NAMES[check.id]}: working again.**`);
}

export async function stored(env: Env): Promise<Health | null> {
  try {
    const h = JSON.parse((await getSetting(env, KEY)) ?? "null");
    return h && Array.isArray(h.checks) && Number.isFinite(Date.parse(h.checked_at)) ? h : null;
  } catch { return null; }
}

export async function check(env: Env, nowMs: number, fetcher: typeof fetch = fetch): Promise<Health> {
  if (env.HUB_ENV === "preview") {
    const off = "TEST COPY: live checks are switched off.";
    return { checked_at: ISO(nowMs), checks: [make("scanner", "unknown", "", off), make("chart_key", "unknown", "", off)] };
  }
  const before = await stored(env);
  if (before && nowMs >= Date.parse(before.checked_at) && nowMs - Date.parse(before.checked_at) < FRESH_MS) return before;
  const was = (id: Check["id"]) => before?.checks.find((c) => c.id === id);
  const checks = await Promise.all([checkScanner(env, was("scanner"), fetcher), checkChartKey(env, fetcher)]);
  for (const c of checks) {
    const old = was(c.id);
    if (c.state === "problem" && !c.since) c.since = old?.code === c.code && old.since ? old.since : ISO(nowMs);
  }
  const health = { checked_at: ISO(nowMs), checks };
  await setSetting(env, KEY, JSON.stringify(health));
  for (const c of checks) await announce(env, c).catch(() => undefined);
  return health;
}
