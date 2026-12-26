-- Public record of changes to a question's resolution terms after people have forecast on it.
-- One row per changed field; fields changed in the same edit share a note and created_at.
CREATE TABLE question_amendments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id TEXT NOT NULL REFERENCES questions(id),
  field TEXT NOT NULL,            -- resolution_criteria | resolution_source | close_time | resolve_by
  old_value TEXT NOT NULL,
  new_value TEXT NOT NULL,
  note TEXT NOT NULL,             -- the admin's public reason, 5–500 characters
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_amendments_question ON question_amendments(question_id, created_at);
