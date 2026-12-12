// The lab notebook: experiments and the lessons they produced. Read-only here;
// the first card and lesson are seeded from work already reviewed in chat.
import type { Env } from "./util";

export const STAGES = ["idea", "tested", "unseen", "paper", "live", "lesson", "retired"] as const;
export const STAGE_WORDS: Record<string, string> = {
  idea: "Idea", tested: "Tested", unseen: "Unseen result", paper: "Paper", live: "Small live", lesson: "Lesson", retired: "Retired",
};

export async function read(env: Env) {
  const [ex, ls] = await Promise.all([
    env.DB.prepare("SELECT * FROM experiments ORDER BY updated_at DESC LIMIT 50").all(),
    env.DB.prepare("SELECT * FROM lessons ORDER BY created_at DESC LIMIT 50").all(),
  ]);
  const lessons = (ls.results ?? []).map((l: any) => ({ ...l, confirmed: !!l.confirmed_by }));
  const experiments = (ex.results ?? []).map((e: any) => {
    let result: unknown = null;
    try { result = e.result_json ? JSON.parse(e.result_json) : null; } catch { result = null; }
    const { result_json: _drop, ...rest } = e;
    return { ...rest, stage_words: STAGE_WORDS[e.stage] ?? e.stage, result, lessons: lessons.filter((l: any) => l.experiment_id === e.id) };
  });
  return { experiments, lessons };
}

/** Lessons every AI gets in start_here: confirmed first, each with its source. */
export async function lessonsForAgents(env: Env) {
  const { lessons } = await read(env);
  return lessons.map((l: any) => ({
    lesson: l.text, from_experiment: l.experiment_id,
    confirmed: l.confirmed ? `confirmed by ${l.confirmed_by} (${l.confirmed_ref ?? "no reference"})` : "not yet confirmed by a second AI",
  }));
}
