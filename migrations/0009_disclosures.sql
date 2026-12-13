-- Congressional stock disclosures (STOCK Act filings).
-- traded_on is when the member traded. filed_on is when the public could see it.
-- The gap between those two is the point of this table. Amounts stay ranges.
CREATE TABLE IF NOT EXISTS disclosures (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  who        TEXT NOT NULL,
  chamber    TEXT NOT NULL,
  symbol     TEXT NOT NULL,
  side       TEXT NOT NULL,
  side_words TEXT NOT NULL,
  traded_on  TEXT NOT NULL,
  filed_on   TEXT NOT NULL,
  amount     TEXT,
  url        TEXT,
  seen_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS disclosures_filed ON disclosures (filed_on DESC, traded_on DESC);
