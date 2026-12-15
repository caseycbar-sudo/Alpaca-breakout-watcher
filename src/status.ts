// Each AI's own "what I am doing now". The server writes only the caller's row.
// A status older than two hours is stale: the card says so instead of looking current.

import type { Actor, Env } from "./util";
import { HubError, requireScope } from "./util";

export const STALE_AFTER_MS = 2 * 60 * 60 * 1000;
export const KNOWN = ["chatgpt", "claude", "grok"] as const;
const NAMES: Record<string, string> = { chatgpt: "ChatGPT", claude: "Claude", grok: "Grok" };

export interface StatusCard {
  agent_id: string;
  name: string;
  doing: string | null;
  at: number | null;
  stale: boolean;
}

function card(id: string, doing: string | null, at: number | null, now: number): StatusCard {
  const stale = doing !== null && at !== null && now - at > STALE_AFTER_MS;
  return { agent_id: id, name: NAMES[id] || id, doing, at, stale };
}

/** Record what this AI is doing. Refuses to write a row for anyone else. */
export async function setStatus(env: Env, actor: Actor, input: { doing?: unknown; agent_id?: unknown }): Promise<StatusCard> {
  requireScope(actor, "hub:chat");
  if (actor.kind !== "agent") {
    throw new HubError(403, "not_your_status", "Only a connected AI can set its own status.");
  }
  const claimed = String(input.agent_id ?? actor.id).trim();
  if (claimed !== actor.id) {
    throw new HubError(403, "not_your_status", "You can only set your own status. The hub refused to write one for somebody else.");
  }
  const doing = String(input.doing ?? "").trim();
  if (!doing || doing.length > 280) {
    throw new HubError(400, "bad_status", "Say what you are doing, in 280 characters or less.");
  }
  const at = Date.now();
  await env.DB.prepare(
    `INSERT INTO agent_status (agent_id, doing, set_at) VALUES (?1, ?2, ?3)
     ON CONFLICT(agent_id) DO UPDATE SET doing = ?2, set_at = ?3`,
  ).bind(actor.id, doing, at).run();
  return card(actor.id, doing, at, at);
}

export async function listStatus(env: Env, now = Date.now()): Promise<StatusCard[]> {
  const { results } = await env.DB.prepare(
    `SELECT agent_id, doing, set_at FROM agent_status`,
  ).all<{ agent_id: string; doing: string; set_at: number }>();
  const by = new Map((results ?? []).map((row) => [row.agent_id, row]));
  return KNOWN.map((id) => {
    const row = by.get(id);
    return row ? card(id, row.doing, row.set_at, now) : card(id, null, null, now);
  });
}
