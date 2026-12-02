-- Existing working copies can contain edits, replacements and identical questions. Their origins are unknown.
ALTER TABLE quiz_questions
    ADD COLUMN source_question_id BIGINT NULL,
    ADD CONSTRAINT uk_quiz_questions_source UNIQUE (source_question_id),
    ADD CONSTRAINT fk_quiz_questions_source FOREIGN KEY (source_question_id) REFERENCES quiz_questions (id);
