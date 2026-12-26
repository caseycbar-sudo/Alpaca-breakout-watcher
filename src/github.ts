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
  if (env.HUB_ENV === "preview") {
    const blocked = { ok: false as const, error: "TEST COPY: live GitHub reports are disabled." };
    return { fetched_at: new Date(nowMs).toISOString(), watcher_runs: blocked, hub_commits: blocked, hub_open_prs: blocked, watcher_note: blocked.error };
  }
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
  const hubGet = async (path: string) => {
    try { return await get(`${HUB}${path}`, env.GITHUB_RUN_TOKEN, fetcher); }
    catch (e) { if (env.GITHUB_RUN_TOKEN) return get(`${HUB}${path}`, undefined, fetcher); throw e; }
  };
  const hub_commits = await part(async () =>
    ((await hubGet(`/commits?sha=trading-hub&per_page=5`)) as Json[]).map((c) => ({
      commit: String(c.sha).slice(0, 7), message: String(c.commit?.message ?? "").split("\n")[0],
      author: c.commit?.author?.name, at: c.commit?.author?.date, url: c.html_url,
    })),
  );
  const hub_open_prs = await part(async () =>
    ((await hubGet(`/pulls?state=open&per_page=10`)) as Json[]).map((p) => ({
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
  if (env.HUB_ENV === "preview") return fetchSnapshot(env, nowMs, fetcher);
  const cached = await getSetting(env, KEY).catch(() => null);
  if (cached) {
    const parsed = JSON.parse(cached);
    if (nowMs - Date.parse(parsed.fetched_at) < FRESH_MS) return parsed;
  }
  const fresh = await fetchSnapshot(env, nowMs, fetcher);
  await setSetting(env, KEY, JSON.stringify(fresh)).catch(() => undefined);
  return fresh;
}

// ------------------------------------------------------------------ code reading
// Read-only tools so any AI with hub access can check real code, not summaries.
// Casey's key may also allow writing; these tools never use it to write.
export const REPOS = { watcher: "driftline-watcher", hub: "Alpaca-breakout-watcher" } as const;
export type RepoName = keyof typeof REPOS;
const DEFAULT_REF: Record<RepoName, string> = { watcher: "main", hub: "trading-hub" };
const MAX_CHARS = 60_000;

async function repoGet(env: Env, repo: RepoName, path: string, fetcher: typeof fetch = fetch): Promise<any> {
  if (env.HUB_ENV === "preview") throw new Error("TEST COPY: live repository reads are disabled.");
  const url = `${API}/${REPOS[repo]}${path}`;
  try {
    return await get(url, env.GITHUB_RUN_TOKEN, fetcher);
  } catch (e) {
    // The hub repo is public: if the key does not cover it, read without the key.
    if (repo === "hub" && env.GITHUB_RUN_TOKEN) return get(url, undefined, fetcher);
    throw e;
  }
}

function plainError(e: unknown, repo: RepoName): never {
  const msg = e instanceof Error ? e.message : "GitHub request failed";
  const hint = /40[134]/.test(msg) && repo === "watcher"
    ? " The hub's GitHub key may not include Contents: Read for driftline-watcher, or the path does not exist."
    : "";
  throw new Error(msg + "." + hint);
}

export async function readCode(env: Env, repo: RepoName, path: string, ref?: string, from = 1, to?: number, fetcher: typeof fetch = fetch) {
  const at = ref || DEFAULT_REF[repo];
  try {
    const body = await repoGet(env, repo, `/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(at)}`, fetcher);
    if (Array.isArray(body)) return { repo, ref: at, path, kind: "folder", entries: body.map((e: any) => ({ name: e.name, type: e.type, size: e.size })) };
    const text = atob(String(body.content ?? "").replace(/\n/g, ""));
    const lines = new TextDecoder().decode(Uint8Array.from(text, (c) => c.charCodeAt(0))).split("\n");
    const end = Math.min(lines.length, to ?? lines.length);
    let out = "", last = from - 1;
    for (let i = from - 1; i < end; i++) {
      const line = `${i + 1}: ${lines[i]}\n`;
      if (out.length + line.length > MAX_CHARS) break;
      out += line;
      last = i + 1;
    }
    return { repo, ref: at, path, kind: "file", sha: body.sha, total_lines: lines.length, shown: `${from}-${last}`, truncated: last < end, text: out };
  } catch (e) {
    plainError(e, repo);
  }
}

export async function getChange(env: Env, repo: RepoName, commit: string, fetcher: typeof fetch = fetch) {
  try {
    const c = await repoGet(env, repo, `/commits/${encodeURIComponent(commit)}`, fetcher);
    let budget = MAX_CHARS;
    const files = (c.files ?? []).map((f: any) => {
      const patch = String(f.patch ?? "");
      const shown = patch.slice(0, Math.max(0, budget));
      budget -= shown.length;
      return { file: f.filename, status: f.status, added: f.additions, removed: f.deletions, patch: shown, patch_truncated: shown.length < patch.length };
    });
    return { repo, commit: c.sha, message: c.commit?.message, author: c.commit?.author?.name, at: c.commit?.author?.date, url: c.html_url, files };
  } catch (e) {
    plainError(e, repo);
  }
}

export async function listChanges(env: Env, repo: RepoName, fetcher: typeof fetch = fetch) {
  try {
    const [prs, commits] = await Promise.all([
      repoGet(env, repo, `/pulls?state=open&per_page=20`, fetcher),
      repoGet(env, repo, `/commits?sha=${DEFAULT_REF[repo]}&per_page=10`, fetcher),
    ]);
    return {
      repo,
      open_pull_requests: prs.map((p: any) => ({ number: p.number, title: p.title, by: p.user?.login, branch: p.head?.ref, commit: p.head?.sha, updated: p.updated_at, url: p.html_url })),
      latest_commits_on: DEFAULT_REF[repo],
      latest_commits: commits.map((c: any) => ({ commit: c.sha, message: String(c.commit?.message ?? "").split("\n")[0], at: c.commit?.author?.date })),
    };
  } catch (e) {
    plainError(e, repo);
  }
}
