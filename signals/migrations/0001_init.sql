-- Sealscripts Signals: initial schema (SPEC §5).
-- All timestamps are integer Unix seconds (UTC).
-- Additions beyond SPEC §5 are marked "not in SPEC §5"; each one saves D1 reads
-- or powers the admin usage meter.

CREATE TABLE users (
  id TEXT PRIMARY KEY,              -- random id
  username TEXT UNIQUE NOT NULL,
  display_name TEXT,
  bio TEXT,
  avatar_url TEXT,                  -- from OAuth provider
  email TEXT NOT NULL,              -- never shown publicly
  tier TEXT NOT NULL DEFAULT 'free',-- free | pro | team (unused in MVP)
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_analyst INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE oauth_accounts (
  provider TEXT NOT NULL,           -- google | github
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (provider, provider_user_id)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,              -- SHA-256 of the session token; raw token only in cookie
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',            -- markdown
  resolution_criteria TEXT NOT NULL,        -- markdown
  resolution_source TEXT NOT NULL,          -- named official source
  region TEXT NOT NULL,     -- CN | SG | MY | ID | US-CN | US-SEA | MULTI
  category TEXT NOT NULL,   -- trade | tariffs | macro | ev-auto | consumer | tech | supply-chain | markets
  type TEXT NOT NULL DEFAULT 'binary',
  open_time INTEGER NOT NULL,
  close_time INTEGER NOT NULL,
  resolve_by INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',     -- draft | open | closed | resolved | annulled
  resolution TEXT,                          -- yes | no | NULL
  resolution_note TEXT,
  resolution_link TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  -- denormalized, updated by snapshots:
  community_p REAL,
  n_forecasters INTEGER NOT NULL DEFAULT 0,
  scored INTEGER NOT NULL DEFAULT 0,        -- 1 once all scores written
  spark TEXT NOT NULL DEFAULT '[]',         -- precomputed sparkline: JSON [[t, p], ...], maintained by cron (not in SPEC §5)
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_questions_status_close ON questions(status, close_time);
CREATE INDEX idx_questions_region ON questions(region, status);
CREATE INDEX idx_questions_category ON questions(category, status);

CREATE TABLE forecasts (               -- append-only: never UPDATE or DELETE
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  question_id TEXT NOT NULL REFERENCES questions(id),
  probability REAL NOT NULL CHECK (probability >= 0.01 AND probability <= 0.99),
  rationale TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_forecasts_q_user_time ON forecasts(question_id, user_id, created_at);
CREATE INDEX idx_forecasts_user_time ON forecasts(user_id, created_at);

CREATE TABLE latest_forecasts (        -- one row per (question, user); maintained on insert
  question_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  probability REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (question_id, user_id)
);
-- Not in SPEC §5: profile pages list a user's forecasts on closed questions.
CREATE INDEX idx_latest_forecasts_user ON latest_forecasts(user_id);

CREATE TABLE snapshots (
  question_id TEXT NOT NULL,
  t INTEGER NOT NULL,
  community_p REAL NOT NULL,
  n_forecasters INTEGER NOT NULL,
  PRIMARY KEY (question_id, t)
);

CREATE TABLE scores (
  user_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  brier REAL NOT NULL,
  community_brier REAL NOT NULL,
  relative REAL NOT NULL,         -- community_brier - brier (positive = beat the crowd)
  coverage REAL NOT NULL,         -- 0..1
  final_p REAL NOT NULL,          -- standing forecast at close (for calibration)
  outcome INTEGER NOT NULL,       -- 1 yes, 0 no
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, question_id)
);
CREATE INDEX idx_scores_question ON scores(question_id);

CREATE TABLE leaderboard (            -- precomputed after each resolution
  user_id TEXT PRIMARY KEY,
  n_resolved INTEGER NOT NULL,
  mean_brier REAL NOT NULL,
  mean_relative REAL NOT NULL,
  mean_coverage REAL NOT NULL,
  rank_score REAL NOT NULL,       -- mean_relative * mean_coverage
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_leaderboard_rank ON leaderboard(rank_score DESC);

-- Not in SPEC §5: approximate daily D1 usage for the admin usage meter,
-- accumulated from each query's `meta` and flushed at most once a minute per isolate.
CREATE TABLE usage_daily (
  day TEXT PRIMARY KEY,           -- YYYY-MM-DD (UTC)
  rows_read INTEGER NOT NULL DEFAULT 0,
  rows_written INTEGER NOT NULL DEFAULT 0,
  queries INTEGER NOT NULL DEFAULT 0
);
