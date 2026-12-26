// Jobs a reviewer approved in chat but never marked done (Casey, 13 Dec 2026).
//
// A chat message does not move a job: only update_task, a "/job" command or the
// job card does. When a reviewer writes "#15 passes" in chat and stops there, the
// job sits in "review" and Casey's count stays high. This finds those jobs so the
// hub can say so. It only points at the message; it never closes a job itself,
// because reading a verdict out of free text can be wrong.

import { type Env, sameAgent } from "./util";

export type Verdict = "pass" | "follow_up";

// A job number in text, but not a PR, run, chat message, commit or issue number.
const JOB_REF = /(?<!\b(?:PR|pr|pull|run|Run|chat|Chat|message|Message|msg|issue|Issue|commit|step|Step)\s{0,2})#(\d{1,5})\b/g;
const FAIL = /\b(follow[- ]?ups?|rework|request(?:ed|ing)? changes|needs?|not yet|before clos\w*|returned|return(?:ing)? (?:it|this|the job)|block(?:ed|er|s)?|gaps?|remaining|still|fails?|failed|does not pass|doesn't pass|not approved|cannot approve|sent back|send back)\b/i;
const PASS = /\b(pass(?:es|ed)?|signed? off|signs off|approved?|approves|lgtm|completed?|ready to close|accepted)\b/i;

const refs = (text: string): number[] => [...text.matchAll(JOB_REF)].map((m) => Number(m[1]));
const LEAD = /^(?:[\s•*\-–]|\(?\d{1,2}[.)]\s)*$/; // nothing but bullets or a list number before it
const JOB_WORD = /\bjobs?\s*$/i;
const LIST_JOIN = /^\s*(?:,|and|&|,\s*and)\s*$/i;

/**
 * Jobs a sentence is about: one that opens it ("• #15 …", "#33 passes"), one
 * right after the word "job" ("Job #33 passes"), and ones listed straight after
 * those ("Jobs #15, #16 and #18 pass"). A number mentioned in passing, such as
 * "reproductions #719 and #735", is not the subject and cannot be passed.
 */
function subjects(sentence: string): number[] {
  const out: number[] = [];
  let lastEnd = -1;
  for (const m of sentence.matchAll(JOB_REF)) {
    const at = m.index!;
    const before = sentence.slice(0, at);
    const subject = LEAD.test(before) || JOB_WORD.test(before) || (lastEnd >= 0 && LIST_JOIN.test(sentence.slice(lastEnd, at)));
    if (subject) {
      out.push(Number(m[1]));
      lastEnd = at + m[0].length;
    }
  }
  return out;
}
const verdictOf = (text: string): Verdict | null => (FAIL.test(text) ? "follow_up" : PASS.test(text) ? "pass" : null);

/**
 * What one chat message says about each job it names. A short line naming no
 * job ("PASS", "FOLLOW-UP") is a heading that the bullets under it inherit; a
 * sentence's own words win over its heading, and any doubt word wins over a
 * pass word. A doubt counts for every job a sentence names; a pass only for the
 * job the sentence is about. A job named with no verdict at all is left out.
 */
export function chatVerdicts(body: string): Map<number, Verdict> {
  const out = new Map<number, Verdict>();
  let section: Verdict | null = null;
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!refs(trimmed).length && trimmed.length <= 40) {
      const heading = verdictOf(trimmed);
      if (heading) section = heading;
      continue;
    }
    // A bullet is about the job it opens with; every sentence in it belongs to
    // that job, and a number later in the bullet ("#733 and #735 stand") is not.
    const bullet = /^[•*\-–]\s*/.test(trimmed) ? subjects(trimmed.split(/(?<=[.!?])\s+/)[0]) : [];
    if (bullet.length) {
      const verdict = verdictOf(trimmed) ?? section;
      if (!verdict) continue;
      for (const id of bullet) if (out.get(id) !== "follow_up") out.set(id, verdict);
      continue;
    }
    // Otherwise sentence by sentence, so "#33 passes. For #22, one check remains." splits cleanly.
    for (const sentence of trimmed.split(/(?<=[.!?])\s+(?=[A-Z#•\-*(])/)) {
      const named = refs(sentence);
      if (!named.length) continue;
      const verdict = verdictOf(sentence) ?? section;
      if (!verdict) continue;
      // A doubt counts against every job the sentence names; a pass only for its subjects.
      for (const id of verdict === "follow_up" ? named : subjects(sentence)) {
        // Within one message, a doubt anywhere about a job beats a pass.
        if (out.get(id) !== "follow_up") out.set(id, verdict);
      }
    }
  }
  return out;
}

export interface ChatSignoff {
  task_id: number;
  title: string;
  reviewer_id: string;
  by: string;
  message_id: number;
  at: number;
  says: string;
}

interface ReviewRow { id: number; title: string; reviewer_id: string; status_changed_at: number | null; updated_at: number }
interface MessageRow { id: number; author_id: string; author_name: string; body: string; created_at: number }

/**
 * Jobs still in "review" whose reviewer (or Casey) approved them in chat after
 * they were submitted, and said nothing doubtful about them since.
 */
export async function approvedInChat(env: Env): Promise<ChatSignoff[]> {
  const review = await env.DB.prepare(
    "SELECT id, title, reviewer_id, status_changed_at, updated_at FROM tasks WHERE status = 'review'",
  ).all<ReviewRow>();
  const jobs = new Map(review.results.map((t) => [t.id, { ...t, since: t.status_changed_at || t.updated_at }]));
  if (!jobs.size) return [];
  const since = Math.min(...[...jobs.values()].map((t) => t.since));
  const messages = await env.DB.prepare(
    `SELECT id, author_id, author_name, body, created_at FROM messages
     WHERE created_at >= ?1 AND author_kind IN ('agent','owner') ORDER BY id DESC LIMIT 400`,
  ).bind(since).all<MessageRow>();
  const latest = new Map<number, { verdict: Verdict; message: MessageRow }>();
  for (const m of messages.results.slice().reverse()) {
    for (const [id, verdict] of chatVerdicts(m.body)) {
      const job = jobs.get(id);
      if (!job || m.created_at < job.since) continue;
      if (!sameAgent(m.author_id, job.reviewer_id) && m.author_id !== "casey") continue;
      latest.set(id, { verdict, message: m });
    }
  }
  return [...latest]
    .filter(([, v]) => v.verdict === "pass")
    .map(([id, v]) => {
      const job = jobs.get(id)!;
      return {
        task_id: id,
        title: job.title,
        reviewer_id: job.reviewer_id,
        by: v.message.author_name,
        message_id: v.message.id,
        at: v.message.created_at,
        says: `${v.message.author_name} approved job #${id} in chat #${v.message.id}, but it is still marked for review. Chat does not close a job: the reviewer or Casey marks it done on the job card or with update_task.`,
      };
    })
    .sort((a, b) => a.task_id - b.task_id);
}
