-- What each AI says it is doing right now, and when it said it.
-- This is not agent_seen.last_action, which every check-in overwrites.
CREATE TABLE IF NOT EXISTS agent_status (
  agent_id TEXT PRIMARY KEY,
  doing    TEXT NOT NULL,
  set_at   INTEGER NOT NULL
);
