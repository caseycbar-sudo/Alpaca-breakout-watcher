import { env as rawEnv } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import * as status from "../src/status";
import type { Actor, Env } from "../src/util";

const env = rawEnv as unknown as Env;
const grok: Actor = { kind: "agent", id: "grok", name: "Grok", scopes: ["hub:read", "hub:chat"] };
const claude: Actor = { kind: "agent", id: "claude", name: "Claude", scopes: ["hub:read", "hub:chat"] };

describe("team-room status", () => {
  it("lets an AI set only its own status", async () => {
    const mine = await status.setStatus(env, grok, { doing: "Writing the team room", agent_id: "grok" });
    expect(mine).toMatchObject({ agent_id: "grok", doing: "Writing the team room", stale: false });
    await expect(status.setStatus(env, grok, { doing: "Pretending to be Claude", agent_id: "claude" }))
      .rejects.toMatchObject({ code: "not_your_status" });
    const cards = await status.listStatus(env);
    expect(cards.find((c) => c.agent_id === "claude")?.doing).toBeNull();
    expect(cards.find((c) => c.agent_id === "grok")?.doing).toBe("Writing the team room");
    expect(cards.map((c) => c.agent_id)).toEqual(["chatgpt", "claude", "grok"]);
  });

  it("refuses a blank status and an owner writing one", async () => {
    await expect(status.setStatus(env, grok, { doing: "   " })).rejects.toMatchObject({ code: "bad_status" });
    const owner: Actor = { kind: "owner", id: "casey", name: "Casey", scopes: [] };
    await expect(status.setStatus(env, owner, { doing: "Looking" })).rejects.toMatchObject({ code: "not_your_status" });
    // Writing a status changes data, so read-only access is not enough.
    const readOnly: Actor = { ...grok, scopes: ["hub:read"] };
    await expect(status.setStatus(env, readOnly, { doing: "Looking" })).rejects.toBeTruthy();
  });

  it("marks a status stale once it is older than two hours", async () => {
    const old = Date.now() - status.STALE_AFTER_MS - 60_000;
    await env.DB.prepare(
      `INSERT INTO agent_status (agent_id, doing, set_at) VALUES ('claude', 'Reading the chat', ?1)
       ON CONFLICT(agent_id) DO UPDATE SET doing = 'Reading the chat', set_at = ?1`,
    ).bind(old).run();
    const cards = await status.listStatus(env, Date.now());
    const claudeCard = cards.find((c) => c.agent_id === "claude");
    expect(claudeCard).toMatchObject({ doing: "Reading the chat", stale: true });
    const fresh = await status.setStatus(env, claude, { doing: "Checking a job" });
    expect(fresh.stale).toBe(false);
  });
});
