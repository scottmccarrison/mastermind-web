CREATE TABLE IF NOT EXISTS scores (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  time_ms     INTEGER NOT NULL,
  guesses     INTEGER NOT NULL,
  seed        INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scores_seed_time
  ON scores (seed, time_ms ASC, guesses ASC);
CREATE INDEX IF NOT EXISTS idx_scores_time
  ON scores (time_ms ASC, guesses ASC);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  ts  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_ts ON rate_limits (ts);
