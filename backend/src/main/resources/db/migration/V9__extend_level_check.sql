-- Keep existing question IDs, enums, counters and option references intact.
ALTER TABLE level_check_questions
    MODIFY mandarin_level ENUM('BEGINNER_1','BEGINNER_2','ELEMENTARY','INTERMEDIATE') NOT NULL;
