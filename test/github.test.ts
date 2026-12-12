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
  it("only ever sends the key to api.github.com", async () => {
    const seen: Array<[string, string | undefined]> = [];
    await fetchSnapshot(env("secret"), 0, (async (u: string, init: any) => {
      seen.push([u, init?.headers?.Authorization]);
      return reply(u.includes("actions") ? { workflow_runs: [] } : []);
    }) as any);
    for (const [u, auth] of seen) if (auth) expect(u.startsWith("https://api.github.com/")).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
  });
});

import { readCode, getChange } from "../src/github";

describe("read-only code tools", () => {
  it("reads a file with line numbers and never sends anything but GET", async () => {
    const methods: string[] = [];
    const content = btoa("a\nb\nc");
    const r: any = await readCode(env("k"), "watcher", "src/x.py", undefined, 2, 3, (async (_u: string, init: any) => {
      methods.push(init?.method ?? "GET");
      return reply({ content, sha: "s" });
    }) as any);
    expect(r.text).toBe("2: b\n3: c\n");
    expect(methods.every((m) => m === "GET")).toBe(true);
  });
  it("falls back to reading the public hub repo without the key", async () => {
    const auths: Array<string | undefined> = [];
    const r: any = await getChange(env("k"), "hub", "abc1234", (async (_u: string, init: any) => {
      auths.push(init?.headers?.Authorization);
      return auths.length === 1 ? reply({}, 404) : reply({ sha: "abc", commit: { message: "m" }, files: [] });
    }) as any);
    expect(r.commit).toBe("abc");
    expect(auths).toEqual(["Bearer k", undefined]);
  });
  it("says plainly when the watcher repo refuses", async () => {
    await expect(readCode(env("k"), "watcher", "x", undefined, 1, undefined, (async () => reply({}, 403)) as any))
      .rejects.toThrow(/Contents: Read/);
  });
});
