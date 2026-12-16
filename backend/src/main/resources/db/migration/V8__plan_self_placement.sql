-- Append values so existing plans keep their original enum meanings and placement history.
ALTER TABLE learning_plans
    MODIFY self_level ENUM('A_LITTLE','NEW_TO_MANDARIN','NOT_SURE','THE_BASICS','ELEMENTARY','INTERMEDIATE') NOT NULL,
    MODIFY placed_level ENUM('BEGINNER_1','BEGINNER_2','NEW_TO_MANDARIN','ELEMENTARY','INTERMEDIATE') NOT NULL,
    MODIFY target_level ENUM('BEGINNER_1','BEGINNER_2','NEW_TO_MANDARIN','ELEMENTARY','INTERMEDIATE') NOT NULL;
