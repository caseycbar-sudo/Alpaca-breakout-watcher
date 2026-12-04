-- The lab notebook (Casey #803, agreed plan #817-#823). Experiments move through
-- stages; lessons are short findings linked to the experiment that proved them.
CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1,
  supersedes TEXT,
  title TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('idea','tested','unseen','paper','live','lesson','retired')),
  claim TEXT NOT NULL,
  comparison TEXT,
  change_mind TEXT,
  rules_ref TEXT,
  data_window TEXT,
  stop_origin TEXT,
  result_summary TEXT,
  result_json TEXT,
  caveat TEXT,
  author TEXT NOT NULL,
  reviewer TEXT,
  review_kind TEXT CHECK (review_kind IS NULL OR review_kind IN ('reproduced','read_only')),
  review_ref TEXT,
  retired_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  experiment_id TEXT REFERENCES experiments(id),
  text TEXT NOT NULL,
  author TEXT NOT NULL,
  confirmed_by TEXT,
  confirmed_ref TEXT,
  created_at INTEGER NOT NULL
);
