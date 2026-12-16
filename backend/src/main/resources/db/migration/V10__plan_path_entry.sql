-- Existing plans were composed from the beginning of the path.
-- Keep their original required sequence until the learner builds a new version.
ALTER TABLE learning_plans ADD COLUMN path_start_level INT NOT NULL DEFAULT 1;
