import { describe, it, expect } from "vitest";
import { fetchSnapshot } from "../src/github";

const env = (token?: string) => ({ GITHUB_RUN_TOKEN: token }) as any;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("GitHub view for hub check-ins", () => {
  it("reports a failed fetch as failed, not as empty", async () => {
    const snap = await fetchSnapshot(env("t"), 0, (async () => reply({}, 403)) as any);
    expect(snap.watcher_runs).toEqual({ ok: false, error: "GitHub answered 403" });
    expect(snap.hub_commits.ok).toBe(false);
  });
  it("says so when no key is set instead of calling GitHub for watcher runs", async () => {
    const urls: string[] = [];
    const snap = await fetchSnapshot(env(), 0, (async (u: string) => { urls.push(u); return reply([]); }) as any);
    expect(snap.watcher_runs).toEqual({ ok: false, error: "No GitHub key is set on the hub" });
    expect(urls.some((u) => u.includes("driftline-watcher"))).toBe(false);
  });
  it("never sends the key to the public hub repo calls", async () => {
    const seen: Array<[string, string | undefined]> = [];
    await fetchSnapshot(env("secret"), 0, (async (u: string, init: any) => {
      seen.push([u, init?.headers?.Authorization]);
      return reply(u.includes("actions") ? { workflow_runs: [] } : []);
    }) as any);
    for (const [u, auth] of seen) expect(Boolean(auth)).toBe(u.includes("driftline-watcher"));
  });
});
