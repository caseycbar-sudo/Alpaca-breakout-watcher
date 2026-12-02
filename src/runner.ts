// Starts the watcher's scan from the hub's Cloudflare timer.
//
// GitHub's own schedule for scan.yml delivered about two runs a day and then
// none, silently. Cloudflare's timer has been reliable, so the hub asks GitHub
// to run the scan instead of waiting for GitHub to remember. Every outcome is
// recorded, success or not, so a stopped runner shows up instead of going quiet.
//
// Cadence: every 10 minutes in the regular session, 9:30 to 16:00 Eastern on
// weekdays. Ten, not five, because each run bills about a minute of the private
// repo's Actions allowance and every five minutes would use nearly all of it.
import type { Env } from "./util";
import { setSetting } from "./db";

export const RUNNER_SETTING = "scan_runner_last";
const WORKFLOW = "https://api.github.com/repos/caseycbar-sudo/driftline-watcher/actions/workflows/scan.yml/dispatches";

export function easternClock(nowMs: number): { weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { weekday, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

export function dueAt(nowMs: number): boolean {
  const { weekday, minutes } = easternClock(nowMs);
  if (weekday < 1 || weekday > 5) return false;
  if (minutes < 9 * 60 + 30 || minutes >= 16 * 60) return false;
  return minutes % 10 < 5; // the timer fires every 5 minutes; act on every other tick
}

export async function maybeStartScan(env: Env, nowMs: number, fetcher: typeof fetch = fetch): Promise<string> {
  if (!dueAt(nowMs)) return "not_due";
  const record = async (outcome: Record<string, unknown>) =>
    setSetting(env, RUNNER_SETTING, JSON.stringify({ at: nowMs, ...outcome }));
  if (!env.GITHUB_RUN_TOKEN) {
    await record({ ok: false, reason: "no_token" });
    return "no_token";
  }
  try {
    const res = await fetcher(WORKFLOW, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_RUN_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "driftline-hub",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref: "main" }),
    });
    // GitHub answers 204 (or 200 with a run id on newer API versions) when it accepted the run.
    const ok = res.status === 204 || res.status === 200;
    await record({ ok, status: res.status });
    return ok ? "started" : `refused_${res.status}`;
  } catch {
    await record({ ok: false, reason: "network" });
    return "network";
  }
}
