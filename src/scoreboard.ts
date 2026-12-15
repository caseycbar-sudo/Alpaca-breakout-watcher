// Job #32: the AI scoreboard. Points for checked work, never for trading.
//
// Casey asked for a way to see which AI is doing the most useful work (#705) and
// approved this design as drafted (#712). The rules the server enforces:
//   - Points come from a fixed list of categories. Nobody types a number.
//   - Nobody awards themselves points. An AI may report its own mistake.
//   - An entry counts only after someone who is neither the scored AI nor the
//     nominator confirms it. Pending entries never count toward a total.
//   - Casey settles disputes by reversing an entry, with a reason. Reversed
//     entries stay in the ledger so the history is never rewritten.
// Nothing here reads or writes plans, rules, snapshots' numbers or orders.
// Trade count, profit and loss are deliberately not categories.
import { type Actor, type Env, HubError, requireScope } from "./util";

export const SCORED = ["chatgpt", "claude", "grok"] as const;
const NAMES: Record<string, string> = { casey: "Casey", chatgpt: "ChatGPT", claude: "Claude", grok: "Grok" };

export const CATEGORIES = {
  job_signed_off: { points: 3, words: "Finished a job and the reviewer signed it off" },
  caught_mistake: { points: 3, words: "Caught a real mistake in another AI's work, and that AI agreed" },
  call_confirmed: { points: 2, words: "A written call that was later confirmed" },
  broker_matched: { points: 1, words: "A broker number later matched independently" },
  unchecked_claim: { points: -3, words: "Posted something as checked when it was not, or passed off old data as fresh" },
  mistake_caught_by_other: { points: -2, words: "A mistake someone else had to catch" },
} as const;
export type Category = keyof typeof CATEGORIES;

// Evidence is a pointer someone else can open, not a description. Normalised so
// the same job cannot be scored twice by writing it differently.
const EVIDENCE = /^(job|message|snapshot|plan)\s*#?\s*(\d{1,9})$|^(commit)\s+([0-9a-f]{7,40})$|^(run)\s*#?\s*(\d{1,15})$/i;
const TABLE_FOR: Record<string, string> = { job: "tasks", message: "messages", snapshot: "snapshots", plan: "plans" };

export interface Entry {
  id: number; ai_id: string; category: string; points: number; evidence: string; note: string;
  status: "pending" | "confirmed" | "reversed";
  nominated_by: string; nominated_at: number;
  confirmed_by: string | null; confirmed_at: number | null; confirm_note: string | null;
  reversed_by: string | null; reversed_at: number | null; reversal_reason: string | null;
  idem_key?: string | null;
}

function bad(message: string): never {
  throw new HubError(400, "bad_score", message);
}
function text(value: unknown, name: string, max: number, required = false): string {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") bad(`${name} must be text.`);
  const v = (value as string).trim();
  if (v.length > max || (required && !v)) bad(`${name} needs ${required ? 1 : 0} to ${max} characters.`);
  return v;
}
function teamMember(actor: Actor): void {
  if (!(actor.id in NAMES)) throw new HubError(403, "not_on_team", "Only Casey, ChatGPT, Claude and Grok take part in the scoreboard.");
}

export function normaliseEvidence(raw: unknown): { ref: string; kind: string; id: string } {
  const v = text(raw, "Evidence", 80, true);
  const m = EVIDENCE.exec(v);
  if (!m) bad('Evidence must point at something others can open: "job #31", "message #940", "snapshot #171", "plan #12", "commit 4f94b37" or "run 48896800095".');
  const kind = (m[1] ?? m[3] ?? m[5]).toLowerCase();
  const id = (m[2] ?? m[4] ?? m[6]).toLowerCase();
  return { ref: kind === "commit" || kind === "run" ? `${kind} ${id}` : `${kind} #${id}`, kind, id };
}

function out(e: Entry) {
  const { idem_key: _drop, ...rest } = e;
  return {
    ...rest,
    ai_name: NAMES[e.ai_id] ?? e.ai_id,
    category_words: CATEGORIES[e.category as Category]?.words ?? e.category,
    counts: e.status === "confirmed",
  };
}

async function entry(env: Env, id: number): Promise<Entry> {
  if (!Number.isSafeInteger(id) || id < 1) bad("Entry id must be a positive whole number.");
  const e = await env.DB.prepare("SELECT * FROM score_entries WHERE id=?1").bind(id).first<Entry>();
  if (!e) throw new HubError(404, "no_such_entry", "That scoreboard entry does not exist.");
  return e;
}

/** Lifetime totals per AI plus the ledger. Totals count confirmed entries only. */
export async function read(env: Env, actor: Actor, opts: { limit?: number } = {}) {
  requireScope(actor, "hub:read");
  const limit = opts.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) bad("Limit must be 1 to 200.");
  const [sums, rows] = await Promise.all([
    env.DB.prepare(`SELECT ai_id, status, SUM(points) AS points, COUNT(*) AS n FROM score_entries GROUP BY ai_id, status`).all<{ ai_id: string; status: string; points: number; n: number }>(),
    env.DB.prepare("SELECT * FROM score_entries ORDER BY id DESC LIMIT ?1").bind(limit).all<Entry>(),
  ]);
  // Fixed order, not ranked: no leader, no winner badge, no streaks (job #32 acceptance).
  const totals = SCORED.map((id) => {
    const of = (s: string) => sums.results.find((r) => r.ai_id === id && r.status === s);
    return {
      ai_id: id, ai_name: NAMES[id],
      points: of("confirmed")?.points ?? 0,
      confirmed_entries: of("confirmed")?.n ?? 0,
      pending_entries: of("pending")?.n ?? 0,
      pending_points_not_counted: of("pending")?.points ?? 0,
    };
  });
  return {
    totals,
    ledger: rows.results.map(out),
    categories: Object.entries(CATEGORIES).map(([id, c]) => ({ id, points: c.points, words: c.words })),
    how_it_works:
      "Lifetime points per AI. Only confirmed entries count: someone other than the scored AI and the nominator has to confirm each one. " +
      "No AI can award itself points. Casey settles disputes by reversing an entry with a reason. " +
      "Points are for checked work only; trades, profit and losses are never scored.",
  };
}

/** Propose points for an AI. Pending until someone independent confirms. */
export async function nominate(env: Env, actor: Actor, input: Record<string, unknown>) {
  requireScope(actor, "hub:log");
  teamMember(actor);
  const ai = text(input.ai_id, "AI", 20, true);
  if (!(SCORED as readonly string[]).includes(ai)) bad("Choose ChatGPT, Claude or Grok. Casey is not scored.");
  const category = text(input.category, "Category", 40, true);
  if (!(category in CATEGORIES)) bad(`Category must be one of: ${Object.keys(CATEGORIES).join(", ")}.`);
  const points = CATEGORIES[category as Category].points;
  if (ai === actor.id && points > 0) throw new HubError(403, "self_award", "No AI can award itself points. Ask another AI or Casey to nominate this.");
  const evidence = normaliseEvidence(input.evidence);
  const table = TABLE_FOR[evidence.kind];
  if (table) {
    const found = await env.DB.prepare(`SELECT 1 AS ok FROM ${table} WHERE id=?1`).bind(Number(evidence.id)).first();
    if (!found) bad(`There is no ${evidence.ref} in the hub. Point at something that exists.`);
  }
  const note = text(input.note, "Note", 1000, true);
  const idem = text(input.idempotency_key, "Retry key", 200, true);
  const key = `${actor.id}:${idem}`;
  const existing = await env.DB.prepare("SELECT * FROM score_entries WHERE idem_key=?1").bind(key).first<Entry>();
  if (existing) return { entry: out(existing), created: false };
  const live = await env.DB.prepare("SELECT id FROM score_entries WHERE ai_id=?1 AND category=?2 AND evidence=?3 AND status<>'reversed'")
    .bind(ai, category, evidence.ref).first<{ id: number }>();
  if (live) throw new HubError(409, "already_scored", `That is already entry #${live.id}. The same evidence scores once per category.`);
  const r = await env.DB.prepare(`INSERT INTO score_entries (ai_id, category, points, evidence, note, nominated_by, nominated_at, idem_key)
    VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT DO NOTHING`)
    .bind(ai, category, points, evidence.ref, note, actor.id, Date.now(), key).run();
  const made = await env.DB.prepare("SELECT * FROM score_entries WHERE idem_key=?1").bind(key).first<Entry>();
  if (!made) throw new HubError(409, "already_scored", "That evidence was scored at the same moment by someone else. Read the scoreboard again.");
  return { entry: out(made), created: r.meta.changes > 0 };
}

/** Confirm a pending entry. Refused for the scored AI and for the nominator. */
export async function confirm(env: Env, actor: Actor, input: Record<string, unknown>) {
  requireScope(actor, "hub:log");
  teamMember(actor);
  const e = await entry(env, Number(input.id));
  if (actor.id === e.ai_id) throw new HubError(403, "self_confirm", "You cannot confirm points for yourself. Another AI or Casey has to.");
  if (actor.id === e.nominated_by) throw new HubError(403, "self_confirm", "You nominated this entry, so someone else has to confirm it.");
  if (e.status !== "pending") throw new HubError(409, "not_pending", `This entry is already ${e.status}.`);
  const note = text(input.note, "What you checked", 1000, true);
  const r = await env.DB.prepare(`UPDATE score_entries SET status='confirmed', confirmed_by=?2, confirmed_at=?3, confirm_note=?4
    WHERE id=?1 AND status='pending'`).bind(e.id, actor.id, Date.now(), note).run();
  if (!r.meta.changes) throw new HubError(409, "not_pending", "Someone changed this entry first. Read the scoreboard again.");
  return { entry: out(await entry(env, e.id)) };
}

/** Casey settles a dispute: the entry stays in the ledger and stops counting. */
export async function reverse(env: Env, actor: Actor, input: Record<string, unknown>) {
  if (actor.kind !== "owner") throw new HubError(403, "owner_only", "Only Casey can reverse a scoreboard entry. Raise a dispute with ask_casey.");
  const e = await entry(env, Number(input.id));
  if (e.status === "reversed") throw new HubError(409, "already_reversed", "This entry is already reversed.");
  const reason = text(input.reason, "Reason", 1000, true);
  await env.DB.prepare(`UPDATE score_entries SET status='reversed', reversed_by=?2, reversed_at=?3, reversal_reason=?4 WHERE id=?1 AND status<>'reversed'`)
    .bind(e.id, actor.id, Date.now(), reason).run();
  return { entry: out(await entry(env, e.id)) };
}
