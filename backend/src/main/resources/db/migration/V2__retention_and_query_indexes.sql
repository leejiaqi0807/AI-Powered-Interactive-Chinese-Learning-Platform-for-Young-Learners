-- ExpiredRecordCleanup removes ended sign-ins and old operation receipts, both found by their time.
ALTER TABLE `refresh_tokens`
  ADD KEY `idx_refresh_tokens_expires_at` (`expires_at`);
ALTER TABLE `operation_receipts`
  ADD COLUMN `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  ADD KEY `idx_operation_receipts_created_at` (`created_at`);

-- Correcting a practice item updates its copies on every learner's Revision list. Without this index the update
-- locks every waiting mistake of every learner.
ALTER TABLE `learning_mistakes`
  ADD KEY `idx_learning_mistakes_item_cleared` (`item_ref`, `cleared_at`);
-- The admin overview counts the learners active in a period, whatever the size of the history before it.
ALTER TABLE `practice_answers`
  ADD KEY `idx_practice_answers_created_student` (`created_at`, `student_id`);

-- No query uses these. Other indexes serve the same tables' lists and foreign keys.
ALTER TABLE `support_requests`
  DROP KEY `idx_support_requests_status_updated`;
ALTER TABLE `lesson_progress`
  DROP KEY `idx_lesson_progress_student_updated`;

-- Nothing reads these. A plan's head start follows from its placed level.
ALTER TABLE `badges`
  DROP COLUMN `icon_key`,
  DROP COLUMN `active`;
ALTER TABLE `learning_plans`
  DROP COLUMN `head_start`;
