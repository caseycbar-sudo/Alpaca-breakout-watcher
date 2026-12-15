-- Master build (Dec 14). Named scanner alerts with repeat-hit counts, and the
-- market heat and regime kept day by day so the gauge has a history.
CREATE TABLE IF NOT EXISTS alert_hits (
  day TEXT NOT NULL,            -- Eastern trading date, YYYY-MM-DD
  symbol TEXT NOT NULL,
  alert TEXT NOT NULL,          -- stable id from the watcher, e.g. squeeze_5
  label TEXT NOT NULL,
  detail TEXT,
  hits INTEGER NOT NULL DEFAULT 1,
  first_at INTEGER NOT NULL,    -- when the hub first received this alert today
  last_at INTEGER NOT NULL,
  last_price REAL,
  day_move_pct REAL,
  relative_volume REAL,
  PRIMARY KEY (day, symbol, alert)
);
CREATE INDEX IF NOT EXISTS alert_hits_day_last ON alert_hits(day, last_at DESC);

CREATE TABLE IF NOT EXISTS market_days (
  day TEXT PRIMARY KEY,
  heat INTEGER,
  heat_max INTEGER,
  up_10 INTEGER,
  top10_avg REAL,
  evaluated INTEGER,
  regime TEXT,
  regime_detail TEXT,
  updated_at INTEGER NOT NULL
);
