-- Monthly standings. A question counts toward the UTC calendar month in which it was resolved.
ALTER TABLE questions ADD COLUMN resolved_at INTEGER;   -- set by the resolve action; NULL unless resolved

-- Questions resolved before this migration: the first score row was written within minutes of resolution.
UPDATE questions
   SET resolved_at = COALESCE((SELECT MIN(s.created_at) FROM scores s WHERE s.question_id = questions.id), resolve_by)
 WHERE status = 'resolved';

CREATE INDEX idx_questions_resolved_at ON questions(resolved_at);

-- A month is frozen by the cron Worker once it has ended and every question resolved in it is scored.
-- After that its standings never change, even if a user's admin flag or the scoring code changes later.
CREATE TABLE months_final (
  month TEXT PRIMARY KEY,         -- YYYY-MM (UTC)
  n_questions INTEGER NOT NULL,   -- questions resolved in the month
  n_ranked INTEGER NOT NULL,      -- forecasters who qualified
  finalized_at INTEGER NOT NULL
);

CREATE TABLE monthly_results (
  month TEXT NOT NULL,
  user_id TEXT NOT NULL,
  rank INTEGER NOT NULL,
  n_resolved INTEGER NOT NULL,
  mean_brier REAL NOT NULL,
  mean_relative REAL NOT NULL,
  mean_coverage REAL NOT NULL,
  rank_score REAL NOT NULL,
  PRIMARY KEY (month, user_id)
);
CREATE INDEX idx_monthly_results_user ON monthly_results(user_id);
