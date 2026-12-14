-- Items are listed by sort_order with id as the tie-break, so the ordering indexes no longer end in created_at.
-- InnoDB appends the primary key to every secondary index, so (parent, sort_order) also serves
-- "order by sort_order, id".
-- Each index is dropped and re-added in one statement because it also backs the parent foreign key.

ALTER TABLE `drag_drop_items`
  DROP INDEX `idx_drag_drop_items_activity_order`,
  ADD INDEX `idx_drag_drop_items_activity_order` (`drag_drop_activity_id`, `sort_order`);

ALTER TABLE `matching_game_items`
  DROP INDEX `idx_matching_game_items_game_order`,
  ADD INDEX `idx_matching_game_items_game_order` (`matching_game_id`, `sort_order`);

ALTER TABLE `quiz_questions`
  DROP INDEX `idx_quiz_questions_quiz_order`,
  ADD INDEX `idx_quiz_questions_quiz_order` (`quiz_id`, `sort_order`);

ALTER TABLE `quiz_options`
  DROP INDEX `idx_quiz_options_question_order`,
  ADD INDEX `idx_quiz_options_question_order` (`question_id`, `sort_order`);
