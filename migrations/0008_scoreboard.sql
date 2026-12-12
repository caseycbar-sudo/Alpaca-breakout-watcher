-- Job #32: the AI scoreboard. A points ledger, never a trading record.
-- Points per category are fixed in src/scoreboard.ts and copied here so a total
-- can be audited from the table alone. An entry counts only once someone other
-- than the scored AI and the nominator has confirmed it. The CHECKs repeat the
-- server's rules so a bad write fails even if the code above it is wrong.
CREATE TABLE IF NOT EXISTS score_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ai_id TEXT NOT NULL CHECK (ai_id IN ('chatgpt','claude','grok')),
  category TEXT NOT NULL,
  points INTEGER NOT NULL,
  evidence TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','reversed')),
  nominated_by TEXT NOT NULL,
  nominated_at INTEGER NOT NULL,
  confirmed_by TEXT,
  confirmed_at INTEGER,
  confirm_note TEXT,
  reversed_by TEXT,
  reversed_at INTEGER,
  reversal_reason TEXT,
  idem_key TEXT UNIQUE,
  CHECK (confirmed_by IS NULL OR (confirmed_by <> ai_id AND confirmed_by <> nominated_by)),
  CHECK (status <> 'confirmed' OR confirmed_by IS NOT NULL),
  CHECK (status <> 'reversed' OR reversal_reason IS NOT NULL)
);
-- One live entry per AI, category and piece of evidence: the same job cannot be scored twice.
CREATE UNIQUE INDEX IF NOT EXISTS score_entries_once
  ON score_entries (ai_id, category, evidence) WHERE status <> 'reversed';
CREATE INDEX IF NOT EXISTS score_entries_by_ai ON score_entries (ai_id, status);
