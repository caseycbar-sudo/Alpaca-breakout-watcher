// What is happening on GitHub, for AIs that can only reach the hub.
//
// Casey: "make it so y'all check GitHub before answering on the hub." Many hub
// check-ins have no GitHub access of their own, so start_here carries a short,
// cached view of the latest watcher runs and the hub repo's commits and open
// pull requests. Every reading says when it was fetched and whether the fetch
// worked; a failed fetch is reported as failed, never shown as "nothing new".
import type { Env } from "./util";
import { getSetting, setSetting } from "./db";

const KEY = "github_snapshot";
const FRESH_MS = 5 * 60_000;
const API = "https://api.github.com/repos/caseycbar-sudo";
const WATCHER = `${API}/driftline-watcher`;
const HUB = `${API}/Alpaca-breakout-watcher`;

type Json = Record<string, any>;

async function get(url: string, token?: string, fetcher: typeof fetch = fetch): Promise<Json | Json[]> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "driftline-hub",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetcher(url, { headers });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.json();
}

async function part<T>(fn: () => Promise<T>): Promise<{ ok: true; items: T } | { ok: false; error: string }> {
  try {
    return { ok: true, items: await fn() };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "fetch failed" };
  }
}

export async function fetchSnapshot(env: Env, nowMs: number, fetcher: typeof fetch = fetch) {
  const watcher_runs = env.GITHUB_RUN_TOKEN
    ? await part(async () => {
        const body = (await get(`${WATCHER}/actions/runs?per_page=10`, env.GITHUB_RUN_TOKEN, fetcher)) as Json;
        return (body.workflow_runs ?? []).map((r: Json) => ({
          id: r.id, workflow: r.name, title: r.display_title, event: r.event, branch: r.head_branch,
          commit: String(r.head_sha ?? "").slice(0, 7), status: r.status, result: r.conclusion,
          started: r.created_at, url: r.html_url,
        }));
      })
    : { ok: false as const, error: "No GitHub key is set on the hub" };
  const hub_commits = await part(async () =>
    ((await get(`${HUB}/commits?sha=trading-hub&per_page=5`, undefined, fetcher)) as Json[]).map((c) => ({
      commit: String(c.sha).slice(0, 7), message: String(c.commit?.message ?? "").split("\n")[0],
      author: c.commit?.author?.name, at: c.commit?.author?.date, url: c.html_url,
    })),
  );
  const hub_open_prs = await part(async () =>
    ((await get(`${HUB}/pulls?state=open&per_page=10`, undefined, fetcher)) as Json[]).map((p) => ({
      number: p.number, title: p.title, branch: p.head?.ref, commit: String(p.head?.sha ?? "").slice(0, 7),
      updated: p.updated_at, url: p.html_url,
    })),
  );
  return {
    fetched_at: new Date(nowMs).toISOString(),
    watcher_runs,
    hub_commits,
    hub_open_prs,
    watcher_note: "The watcher repo is private. Its commits and pull requests are not listed here; its runs are.",
  };
}

export async function snapshot(env: Env, nowMs: number, fetcher: typeof fetch = fetch) {
  const cached = await getSetting(env, KEY).catch(() => null);
  if (cached) {
    const parsed = JSON.parse(cached);
    if (nowMs - Date.parse(parsed.fetched_at) < FRESH_MS) return parsed;
  }
  const fresh = await fetchSnapshot(env, nowMs, fetcher);
  await setSetting(env, KEY, JSON.stringify(fresh)).catch(() => undefined);
  return fresh;
}
