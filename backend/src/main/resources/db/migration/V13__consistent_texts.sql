-- Learn names its levels HSK 1, HSK 2, …: the built-in checkpoints carry the same name everywhere else too.
UPDATE learn_lessons
SET title = CONCAT('HSK ', SUBSTRING(title, 7))
WHERE lesson_kind = 'CHECKPOINT' AND title IN ('Level 1 checkpoint', 'Level 3 checkpoint');

-- A reminder can be read on a later day.
UPDATE notifications
SET message = REPLACE(message, 'today''s goal', 'your daily goal')
WHERE notification_type = 'DAILY_GOAL_REMINDER';

-- The limits count each user's requests. There is none for the platform as a whole.
UPDATE ai_usage_logs
SET error_summary = 'The user reached their own AI request limit.'
WHERE error_summary = 'Platform AI request quota exceeded.';
