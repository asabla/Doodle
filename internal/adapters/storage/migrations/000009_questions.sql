ALTER TABLE research_records ADD COLUMN question_state TEXT NOT NULL DEFAULT ''
  CHECK (question_state IN ('','open','deferred','resolved','reopened'));
ALTER TABLE research_records ADD COLUMN question_reason TEXT NOT NULL DEFAULT '';
UPDATE research_records SET question_state='open' WHERE kind='question';
CREATE INDEX question_queue ON research_records(kind, archived, question_state, id);
