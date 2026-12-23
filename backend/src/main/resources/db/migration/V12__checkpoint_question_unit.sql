-- A checkpoint asks about every unit of its level. Naming that unit lets it leave out one that is not published.
ALTER TABLE learn_questions
    ADD COLUMN source_unit_id BIGINT NULL,
    ADD CONSTRAINT fk_learn_questions_source_unit FOREIGN KEY (source_unit_id) REFERENCES learn_units (id);

-- The two built-in checkpoints ask in a fixed order. Any other checkpoint keeps asking all of its questions.
UPDATE learn_questions question
    JOIN learn_lessons lesson ON lesson.id = question.lesson_id AND lesson.lesson_kind = 'CHECKPOINT'
    JOIN learn_units home ON home.id = lesson.unit_id
    JOIN learn_units source ON source.path_level = home.path_level AND source.position = CASE
        WHEN home.position = 4 THEN ELT(question.position, 1, 1, 2, 2, 3, 3, 4, 4, 2, 3)
        ELSE ELT(question.position, 9, 9, 9, 9, 10, 10, 10, 10, 10, 10)
    END
SET question.source_unit_id = source.id
WHERE (home.position = 4 AND lesson.title = 'Level 1 checkpoint')
   OR (home.position = 10 AND lesson.title = 'Level 3 checkpoint');
