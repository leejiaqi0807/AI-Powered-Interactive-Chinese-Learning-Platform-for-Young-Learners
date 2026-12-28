-- Unified MandarinSpark baseline for an empty database in every profile. Hibernate validates the mappings.
-- Create parents before their dependents so MySQL enforces foreign keys throughout initialization.
-- After applying this baseline, use a new migration for subsequent schema changes.

-- Accounts, sessions and platform settings

CREATE TABLE `users` (
  `active` bit(1) NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `preferred_language` varchar(10) DEFAULT NULL,
  `display_name` varchar(120) NOT NULL,
  `email` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `session_version` bigint NOT NULL,
  `deleted_at` datetime(6) DEFAULT NULL,
  `notify_review_queues` bit(1) NOT NULL,
  `email_verified_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_users_email` (`email`),
  KEY `idx_users_created_at` (`created_at`),
  CONSTRAINT `chk_users_session_version_non_negative` CHECK ((`session_version` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `roles` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `name` enum('ADMIN','STUDENT') NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_roles_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `user_roles` (
  `role_id` bigint NOT NULL,
  `user_id` bigint NOT NULL,
  PRIMARY KEY (`user_id`,`role_id`),
  KEY `fk_user_roles_role` (`role_id`),
  CONSTRAINT `fk_user_roles_role` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`),
  CONSTRAINT `fk_user_roles_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `student_profiles` (
  `total_points` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `user_id` bigint NOT NULL,
  `daily_goal_xp` int NOT NULL,
  `plan_setup_state` enum('COMPLETED','NOT_STARTED','SKIPPED') NOT NULL,
  `hint_mode` enum('AUTOMATIC','OFF','ON_REQUEST') NOT NULL,
  `plan_skip_revision` bigint NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_student_profiles_user_id` (`user_id`),
  CONSTRAINT `fk_student_profiles_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_student_profiles_daily_goal_xp` CHECK ((`daily_goal_xp` in (10,20,30)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `admin_invites` (
  `accepted_at` datetime(6) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `email` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  `token_hash` varchar(64) NOT NULL,
  `cancelled_at` datetime(6) DEFAULT NULL,
  `unaccepted_email` varchar(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin GENERATED ALWAYS AS ((case when (`accepted_at` is null) then `email` else NULL end)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_admin_invites_token_hash` (`token_hash`),
  UNIQUE KEY `uk_admin_invites_unaccepted_email` (`unaccepted_email`),
  KEY `idx_admin_invites_email` (`email`),
  KEY `idx_admin_invites_pending` (`accepted_at`,`cancelled_at`,`expires_at`),
  CONSTRAINT `chk_admin_invites_not_accepted_and_cancelled` CHECK (((`accepted_at` is null) or (`cancelled_at` is null)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `email_confirmation_tokens` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `user_id` bigint NOT NULL,
  `email` varchar(150) NOT NULL,
  `token_hash` varchar(64) NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `used_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_email_confirmation_tokens_hash` (`token_hash`),
  KEY `idx_email_confirmation_tokens_user` (`user_id`,`created_at`),
  CONSTRAINT `fk_email_confirmation_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `email_change_tokens` (
  `created_at` datetime(6) NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `used_at` datetime(6) DEFAULT NULL,
  `user_id` bigint NOT NULL,
  `new_email` varchar(150) NOT NULL,
  `token_hash` varchar(64) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_email_change_tokens_token_hash` (`token_hash`),
  KEY `idx_email_change_tokens_user_open` (`user_id`,`used_at`,`expires_at`),
  CONSTRAINT `fk_email_change_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `password_reset_tokens` (
  `created_at` datetime(6) NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `used_at` datetime(6) DEFAULT NULL,
  `user_id` bigint NOT NULL,
  `token_hash` varchar(64) NOT NULL,
  `active_token_user_id` bigint GENERATED ALWAYS AS ((case when (`used_at` is null) then `user_id` else NULL end)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_password_reset_tokens_token_hash` (`token_hash`),
  UNIQUE KEY `uk_password_reset_tokens_active_user` (`active_token_user_id`),
  KEY `idx_password_reset_tokens_user_id` (`user_id`),
  CONSTRAINT `fk_password_reset_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_password_reset_tokens_used_after_created` CHECK (((`used_at` is null) or (`used_at` >= `created_at`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `refresh_tokens` (
  `created_at` datetime(6) NOT NULL,
  `expires_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `revoked_at` datetime(6) DEFAULT NULL,
  `rotated_at` datetime(6) DEFAULT NULL,
  `updated_at` datetime(6) NOT NULL,
  `user_id` bigint NOT NULL,
  `family_id` varchar(36) NOT NULL,
  `replaced_by_token_hash` varchar(64) DEFAULT NULL,
  `token_hash` varchar(64) NOT NULL,
  `persistent` bit(1) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refresh_tokens_token_hash` (`token_hash`),
  KEY `idx_refresh_tokens_family_active` (`user_id`,`family_id`,`revoked_at`,`expires_at`),
  KEY `idx_refresh_tokens_user_revoked` (`user_id`,`revoked_at`),
  CONSTRAINT `fk_refresh_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_refresh_tokens_expiry_after_created` CHECK ((`expires_at` > `created_at`)),
  CONSTRAINT `chk_refresh_tokens_replacement_on_rotation` CHECK ((((`rotated_at` is null) and (`replaced_by_token_hash` is null)) or ((`rotated_at` is not null) and (`replaced_by_token_hash` is not null)))),
  CONSTRAINT `chk_refresh_tokens_revoked_after_created` CHECK (((`revoked_at` is null) or (`revoked_at` >= `created_at`))),
  CONSTRAINT `chk_refresh_tokens_rotated_after_created` CHECK (((`rotated_at` is null) or (`rotated_at` >= `created_at`)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `system_settings` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `setting_key` varchar(100) NOT NULL,
  `setting_value` varchar(2000) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_system_settings_setting_key` (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `audit_logs` (
  `actor_user_id` bigint DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `target_id` bigint DEFAULT NULL,
  `updated_at` datetime(6) NOT NULL,
  `action_type` varchar(100) NOT NULL,
  `target_type` varchar(100) DEFAULT NULL,
  `actor_email` varchar(150) DEFAULT NULL,
  `description` longtext,
  `request_id` varchar(120) DEFAULT NULL,
  `target_label` varchar(255) DEFAULT NULL,
  `reason` varchar(1000) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_audit_logs_created_at` (`created_at`),
  KEY `idx_audit_logs_action_created_at` (`action_type`,`created_at`),
  KEY `idx_audit_logs_target_created` (`target_type`,`target_id`,`created_at`),
  KEY `idx_audit_logs_actor_created` (`actor_user_id`,`created_at`),
  CONSTRAINT `fk_audit_logs_actor_user` FOREIGN KEY (`actor_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Classes, lessons and video

CREATE TABLE `learning_categories` (
  `sort_order` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `name` varchar(120) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_learning_categories_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `course_packages` (
  `category_id` bigint DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `description` varchar(2000) DEFAULT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `best_after_unit` int DEFAULT NULL,
  `archived_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_course_packages_category` (`category_id`),
  KEY `idx_course_packages_status_created_at` (`content_status`,`created_at`),
  KEY `idx_course_packages_status_updated` (`content_status`,`updated_at`),
  CONSTRAINT `fk_course_packages_category` FOREIGN KEY (`category_id`) REFERENCES `learning_categories` (`id`),
  CONSTRAINT `chk_course_packages_archived_at` CHECK ((((`content_status` = _utf8mb4'ARCHIVED') and (`archived_at` is not null)) or ((`content_status` <> _utf8mb4'ARCHIVED') and (`archived_at` is null))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `learning_modules` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `course_package_id` bigint NOT NULL,
  `sort_order` int NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_learning_modules_class_order` (`course_package_id`,`sort_order`),
  CONSTRAINT `fk_learning_modules_class` FOREIGN KEY (`course_package_id`) REFERENCES `course_packages` (`id`),
  CONSTRAINT `chk_learning_modules_order` CHECK (`sort_order` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `lessons` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `module_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `status_before_archive` enum('ARCHIVED','DRAFT','PUBLISHED') DEFAULT NULL,
  `unit_position` int NOT NULL,
  `revision_of_lesson_id` bigint DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_lessons_revision_of` (`revision_of_lesson_id`),
  KEY `idx_lessons_status_updated` (`content_status`,`updated_at`),
  KEY `idx_lessons_module_position` (`module_id`,`unit_position`),
  CONSTRAINT `fk_lessons_revision_of` FOREIGN KEY (`revision_of_lesson_id`) REFERENCES `lessons` (`id`),
  CONSTRAINT `fk_lessons_module` FOREIGN KEY (`module_id`) REFERENCES `learning_modules` (`id`),
  CONSTRAINT `chk_lessons_status_before_archive` CHECK ((((`content_status` = _utf8mb4'ARCHIVED') and (`status_before_archive` is not null) and (`status_before_archive` in (_utf8mb4'DRAFT',_utf8mb4'PUBLISHED'))) or ((`content_status` <> _utf8mb4'ARCHIVED') and (`status_before_archive` is null))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `lesson_key_phrases` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `lesson_id` bigint NOT NULL,
  `chinese` varchar(100) NOT NULL,
  `pinyin` varchar(200) NOT NULL,
  `meaning` varchar(300) NOT NULL,
  `sort_order` int NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_lesson_key_phrases_lesson` (`lesson_id`,`sort_order`),
  CONSTRAINT `fk_lesson_key_phrases_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `uploaded_files` (
  `created_at` datetime(6) NOT NULL,
  `file_size` bigint NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `owner_user_id` bigint DEFAULT NULL,
  `updated_at` datetime(6) NOT NULL,
  `content_type` varchar(120) NOT NULL,
  `file_name` varchar(255) NOT NULL,
  `stored_file_name` varchar(255) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_uploaded_files_stored_file_name` (`stored_file_name`),
  KEY `idx_uploaded_files_owner_user_id` (`owner_user_id`),
  CONSTRAINT `fk_uploaded_files_owner_user` FOREIGN KEY (`owner_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_uploaded_files_file_size_non_negative` CHECK ((`file_size` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `recorded_lesson_videos` (
  `active` bit(1) NOT NULL,
  `duration_seconds` int DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `lesson_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `uploaded_file_id` bigint DEFAULT NULL,
  `title` varchar(200) NOT NULL,
  `external_video_url` varchar(500) DEFAULT NULL,
  `source_type` enum('EXTERNAL_URL','UPLOADED_FILE') NOT NULL,
  `revision_source_id` bigint DEFAULT NULL,
  `active_lesson_id` bigint GENERATED ALWAYS AS (IF(`active`, `lesson_id`, NULL)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_recorded_videos_active_lesson` (`active_lesson_id`),
  KEY `idx_recorded_videos_uploaded_file_id` (`uploaded_file_id`),
  KEY `idx_recorded_videos_lesson_active` (`lesson_id`,`active`),
  KEY `fk_recorded_videos_revision_source` (`revision_source_id`),
  CONSTRAINT `fk_recorded_videos_revision_source` FOREIGN KEY (`revision_source_id`) REFERENCES `recorded_lesson_videos` (`id`),
  CONSTRAINT `fk_recorded_lesson_videos_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`),
  CONSTRAINT `fk_recorded_lesson_videos_uploaded_file` FOREIGN KEY (`uploaded_file_id`) REFERENCES `uploaded_files` (`id`),
  CONSTRAINT `chk_recorded_videos_duration_non_negative` CHECK (((`duration_seconds` is null) or (`duration_seconds` >= 0))),
  CONSTRAINT `chk_recorded_videos_source_reference` CHECK ((((`source_type` = _utf8mb4'UPLOADED_FILE') and (`uploaded_file_id` is not null) and (`external_video_url` is null)) or ((`source_type` = _utf8mb4'EXTERNAL_URL') and (`uploaded_file_id` is null) and (`external_video_url` is not null) and (char_length(trim(`external_video_url`)) > 0))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- join_request_id matches a join with its readback. It is empty for a client that sends none.
CREATE TABLE `class_enrolments` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `student_id` bigint NOT NULL,
  `course_package_id` bigint NOT NULL,
  `joined_at` datetime(6) NOT NULL,
  `join_request_id` binary(16) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_class_enrolments_student_class` (`student_id`,`course_package_id`),
  KEY `idx_class_enrolments_class_id` (`course_package_id`),
  CONSTRAINT `fk_class_enrolments_class` FOREIGN KEY (`course_package_id`) REFERENCES `course_packages` (`id`),
  CONSTRAINT `fk_class_enrolments_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `video_progress` (
  `completed` bit(1) NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `recorded_video_id` bigint NOT NULL,
  `student_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `version` bigint NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_video_progress_student_video` (`student_id`,`recorded_video_id`),
  KEY `idx_video_progress_recorded_video_id` (`recorded_video_id`),
  CONSTRAINT `fk_video_progress_recorded_video` FOREIGN KEY (`recorded_video_id`) REFERENCES `recorded_lesson_videos` (`id`),
  CONSTRAINT `fk_video_progress_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `class_activity_completions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `student_id` bigint NOT NULL,
  `lesson_id` bigint NOT NULL,
  `activity_type` enum('FLASHCARDS','MATCHING','TRACING') NOT NULL,
  `activity_id` bigint NOT NULL,
  `completed_at` datetime(6) NOT NULL,
  `times_completed` int NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_class_activity_completions_student_activity` (`student_id`,`activity_type`,`activity_id`),
  KEY `idx_class_activity_completions_lesson` (`lesson_id`,`student_id`),
  CONSTRAINT `fk_class_activity_completions_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`),
  CONSTRAINT `fk_class_activity_completions_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `lesson_progress` (
  `completed` bit(1) NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `last_accessed_at` datetime(6) DEFAULT NULL,
  `lesson_id` bigint NOT NULL,
  `student_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `version` bigint NOT NULL,
  `completed_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_lesson_progress_student_lesson` (`student_id`,`lesson_id`),
  KEY `idx_lesson_progress_lesson_id` (`lesson_id`),
  KEY `idx_lesson_progress_student_updated` (`student_id`,`updated_at`),
  KEY `idx_lesson_progress_completed_at` (`completed`,`completed_at`),
  KEY `idx_lesson_progress_last_accessed` (`last_accessed_at`),
  CONSTRAINT `fk_lesson_progress_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`),
  CONSTRAINT `fk_lesson_progress_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Quizzes and attempts

CREATE TABLE `quizzes` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `lesson_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `revision_source_id` bigint DEFAULT NULL,
  `hints_allowed` bit(1) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_quizzes_lesson` (`lesson_id`),
  KEY `fk_quizzes_revision_source` (`revision_source_id`),
  CONSTRAINT `fk_quizzes_revision_source` FOREIGN KEY (`revision_source_id`) REFERENCES `quizzes` (`id`),
  CONSTRAINT `fk_quizzes_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `quiz_questions` (
  `points` int NOT NULL,
  `sort_order` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `quiz_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `question_type` varchar(50) NOT NULL,
  `correct_answer_text` varchar(1000) DEFAULT NULL,
  `explanation` varchar(2000) DEFAULT NULL,
  `question_text` longtext NOT NULL,
  `hint` varchar(1000) DEFAULT NULL,
  `audio_url` varchar(500) DEFAULT NULL,
  `image_url` varchar(500) DEFAULT NULL,
  `ai_draft` bit(1) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_quiz_questions_quiz_order` (`quiz_id`,`sort_order`),
  CONSTRAINT `fk_quiz_questions_quiz` FOREIGN KEY (`quiz_id`) REFERENCES `quizzes` (`id`),
  CONSTRAINT `chk_quiz_questions_points_positive` CHECK ((`points` > 0)),
  CONSTRAINT `chk_quiz_questions_question_type` CHECK (((`question_type` collate utf8mb4_bin) in (_utf8mb4'MULTIPLE_CHOICE',_utf8mb4'TRUE_FALSE',_utf8mb4'FILL_BLANK',_utf8mb4'MATCH_WORD_MEANING',_utf8mb4'MATCH_WORD_IMAGE',_utf8mb4'LISTEN_CHOOSE',_utf8mb4'REARRANGE_SENTENCE',_utf8mb4'CHOOSE_PINYIN',_utf8mb4'CHOOSE_TONE',_utf8mb4'CHARACTER_MEANING'))),
  CONSTRAINT `chk_quiz_questions_sort_order_non_negative` CHECK ((`sort_order` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `quiz_options` (
  `correct_option` bit(1) NOT NULL,
  `sort_order` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `question_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `option_text` longtext NOT NULL,
  `feedback` varchar(300) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_quiz_options_question_order` (`question_id`,`sort_order`),
  CONSTRAINT `fk_quiz_options_question` FOREIGN KEY (`question_id`) REFERENCES `quiz_questions` (`id`),
  CONSTRAINT `chk_quiz_options_sort_order_non_negative` CHECK ((`sort_order` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `quiz_attempts` (
  `max_score` bigint DEFAULT NULL,
  `score` bigint DEFAULT NULL,
  `submitted` bit(1) NOT NULL,
  `completed_at` datetime(6) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `quiz_id` bigint NOT NULL,
  `student_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_quiz_attempts_quiz_id` (`quiz_id`),
  KEY `idx_quiz_attempts_completed_at` (`completed_at`),
  KEY `idx_quiz_attempts_student_quiz_submitted` (`student_id`,`quiz_id`,`submitted`),
  CONSTRAINT `fk_quiz_attempts_quiz` FOREIGN KEY (`quiz_id`) REFERENCES `quizzes` (`id`),
  CONSTRAINT `fk_quiz_attempts_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`),
  CONSTRAINT `chk_quiz_attempts_completion_state` CHECK ((((`submitted` = 0x00) and (`completed_at` is null)) or ((`submitted` = 0x01) and (`completed_at` is not null)))),
  CONSTRAINT `chk_quiz_attempts_wide_score_bounds` CHECK ((((`score` is null) and (`max_score` is null)) or ((`score` is not null) and (`max_score` is not null) and (`score` >= 0) and (`max_score` >= `score`))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `quiz_attempt_answers` (
  `correct` bit(1) NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `question_id` bigint NOT NULL,
  `quiz_attempt_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `answer_text` longtext,
  `selected_option_id` bigint DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_quiz_attempt_answers_attempt_question` (`quiz_attempt_id`,`question_id`),
  KEY `idx_quiz_attempt_answers_question_id` (`question_id`),
  KEY `idx_quiz_attempt_answers_selected_option_id` (`selected_option_id`),
  CONSTRAINT `fk_quiz_attempt_answers_question` FOREIGN KEY (`question_id`) REFERENCES `quiz_questions` (`id`),
  CONSTRAINT `fk_quiz_attempt_answers_selected_option` FOREIGN KEY (`selected_option_id`) REFERENCES `quiz_options` (`id`),
  CONSTRAINT `fk_quiz_attempt_answers_quiz_attempt` FOREIGN KEY (`quiz_attempt_id`) REFERENCES `quiz_attempts` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Learning path, placement and study plans

CREATE TABLE `learn_units` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `position` int NOT NULL,
  `path_level` int NOT NULL,
  `title` varchar(120) NOT NULL,
  `title_zh` varchar(40) NOT NULL,
  `hsk_level` int NOT NULL,
  `icon_key` varchar(40) NOT NULL,
  `publish_status` enum('DRAFT','PUBLISHED') NOT NULL,
  `guidebook_tips` text,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_learn_units_position` (`position`),
  KEY `idx_learn_units_status` (`publish_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `learn_unit_phrases` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `unit_id` bigint NOT NULL,
  `position` int NOT NULL,
  `hanzi` varchar(100) NOT NULL,
  `pinyin` varchar(200) NOT NULL,
  `meaning` varchar(200) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_learn_unit_phrases_unit` (`unit_id`,`position`),
  CONSTRAINT `fk_learn_unit_phrases_unit` FOREIGN KEY (`unit_id`) REFERENCES `learn_units` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `learn_lessons` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `unit_id` bigint NOT NULL,
  `position` int NOT NULL,
  `title` varchar(120) NOT NULL,
  `lesson_kind` enum('BONUS','CHECKPOINT','LESSON','REVIEW') NOT NULL,
  `minutes` int NOT NULL,
  `xp_reward` int NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_learn_lessons_unit_position` (`unit_id`,`position`),
  CONSTRAINT `fk_learn_lessons_unit` FOREIGN KEY (`unit_id`) REFERENCES `learn_units` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- A checkpoint asks about every unit of its level. source_unit_id names that unit, so that the checkpoint can leave out
-- one that is not published.
CREATE TABLE `learn_questions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `lesson_id` bigint NOT NULL,
  `position` int NOT NULL,
  `question_kind` enum('HANZI','LISTEN_BUILD','LISTEN_CHOOSE','MEANING','PINYIN','TRANSLATE_BUILD') NOT NULL,
  `hanzi` varchar(200) DEFAULT NULL,
  `pinyin` varchar(300) DEFAULT NULL,
  `meaning` varchar(300) DEFAULT NULL,
  `audio_text` varchar(200) DEFAULT NULL,
  `choices` text NOT NULL,
  `answer` varchar(300) NOT NULL,
  `explanation` varchar(500) DEFAULT NULL,
  `source_unit_id` bigint DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_learn_questions_lesson` (`lesson_id`,`position`),
  KEY `fk_learn_questions_source_unit` (`source_unit_id`),
  CONSTRAINT `fk_learn_questions_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `learn_lessons` (`id`),
  CONSTRAINT `fk_learn_questions_source_unit` FOREIGN KEY (`source_unit_id`) REFERENCES `learn_units` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `learn_lesson_completions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `student_id` bigint NOT NULL,
  `lesson_id` bigint NOT NULL,
  `best_accuracy` int NOT NULL,
  `attempts` int NOT NULL,
  `first_completed_at` datetime(6) NOT NULL,
  `last_completed_at` datetime(6) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_learn_lesson_completions_student_lesson` (`student_id`,`lesson_id`),
  KEY `idx_learn_lesson_completions_lesson` (`lesson_id`),
  KEY `idx_learn_lesson_completions_first_completed` (`first_completed_at`),
  KEY `idx_learn_lesson_completions_last_completed` (`last_completed_at`),
  KEY `idx_learn_lesson_completions_student_first` (`student_id`,`first_completed_at`),
  CONSTRAINT `fk_learn_lesson_completions_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `learn_lessons` (`id`),
  CONSTRAINT `fk_learn_lesson_completions_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The first question in each published level, difficulty and skill wins the selection tie.
CREATE TABLE `level_check_questions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `prompt` varchar(300) NOT NULL,
  `hanzi` varchar(100) DEFAULT NULL,
  `pinyin` varchar(200) DEFAULT NULL,
  `audio_text` varchar(200) DEFAULT NULL,
  `skill` enum('CHARACTERS','GRAMMAR','IDIOMS','LISTENING','NUMBERS','PINYIN','SENTENCES','VOCABULARY') NOT NULL,
  `difficulty` enum('EASY','HARD','MEDIUM') NOT NULL,
  `mandarin_level` enum('BEGINNER_1','BEGINNER_2','ELEMENTARY','INTERMEDIATE') NOT NULL,
  `publish_status` enum('DRAFT','PUBLISHED') NOT NULL,
  `answered_count` int NOT NULL,
  `correct_count` int NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_level_check_questions_pick` (`publish_status`,`mandarin_level`,`difficulty`,`skill`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `level_check_options` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `question_id` bigint NOT NULL,
  `position` int NOT NULL,
  `option_text` varchar(200) NOT NULL,
  `correct` bit(1) NOT NULL,
  `explanation` varchar(300) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_level_check_options_question` (`question_id`,`position`),
  CONSTRAINT `fk_level_check_options_question` FOREIGN KEY (`question_id`) REFERENCES `level_check_questions` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `level_check_run_counts` (
  `run_id` char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `counted_through` int NOT NULL,
  `last_seen_at` datetime(6) NOT NULL,
  PRIMARY KEY (`run_id`),
  KEY `idx_level_check_run_counts_last_seen` (`last_seen_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- path_start_level is the first required level of the path when the plan was made. Earlier levels are optional review.
CREATE TABLE `learning_plans` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `student_id` bigint NOT NULL,
  `version` int NOT NULL,
  `active` bit(1) NOT NULL,
  `plan_reason` enum('EVERYDAY','JUST_FOR_ME','OTHER','STUDY','TRAVEL','WORK') NOT NULL,
  `reason_text` varchar(120) DEFAULT NULL,
  `goal_picks` varchar(400) NOT NULL,
  `goal_text` varchar(200) DEFAULT NULL,
  `deadline` date DEFAULT NULL,
  `plan_pace` enum('HOURS_1_TO_2','HOURS_2_PLUS','MINUTES_30_TO_60','UNDER_30_MIN') NOT NULL,
  `focus_skills` varchar(60) NOT NULL,
  `self_level` enum('A_LITTLE','NEW_TO_MANDARIN','NOT_SURE','THE_BASICS','ELEMENTARY','INTERMEDIATE') NOT NULL,
  `placed_level` enum('BEGINNER_1','BEGINNER_2','NEW_TO_MANDARIN','ELEMENTARY','INTERMEDIATE') NOT NULL,
  `head_start` bit(1) NOT NULL,
  `known_skills` varchar(200) NOT NULL,
  `new_skills` varchar(200) NOT NULL,
  `level_checked_at` datetime(6) DEFAULT NULL,
  `level_check_answered` int NOT NULL,
  `target_level` enum('BEGINNER_1','BEGINNER_2','NEW_TO_MANDARIN','ELEMENTARY','INTERMEDIATE') NOT NULL,
  `ai_assisted` bit(1) NOT NULL,
  `goal_title` varchar(80) DEFAULT NULL,
  `goal_summary` varchar(500) DEFAULT NULL,
  `work_on` text,
  `outcomes` text,
  `milestone_week` int DEFAULT NULL,
  `milestone_text` varchar(400) DEFAULT NULL,
  `starts_on` date NOT NULL,
  `total_weeks` int NOT NULL,
  `content_weeks` int NOT NULL,
  `confirmed` bit(1) NOT NULL,
  `picked_class_id` bigint DEFAULT NULL,
  `path_start_level` int NOT NULL DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_learning_plans_student_version` (`student_id`,`version`),
  KEY `idx_learning_plans_student_active` (`student_id`,`active`),
  CONSTRAINT `fk_learning_plans_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `learning_plan_steps` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `plan_id` bigint NOT NULL,
  `position` int NOT NULL,
  `step_kind` enum('CLASS','LEARN_UNIT') NOT NULL,
  `ref_id` bigint NOT NULL,
  `title` varchar(200) NOT NULL,
  `reason` varchar(300) DEFAULT NULL,
  `goal_picks` varchar(400) NOT NULL,
  `quick_review` bit(1) NOT NULL,
  `week_from` int NOT NULL,
  `week_to` int NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_learning_plan_steps_plan_position` (`plan_id`,`position`),
  CONSTRAINT `fk_learning_plan_steps_plan` FOREIGN KEY (`plan_id`) REFERENCES `learning_plans` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Practice and revision

CREATE TABLE `flashcards` (
  `hsk_level` int DEFAULT NULL,
  `xp_reward` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `created_by_user_id` bigint DEFAULT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `learning_stage` enum('GUIDED','INDEPENDENT','SCAFFOLDED') DEFAULT NULL,
  `lesson_id` bigint DEFAULT NULL,
  `revision_source_id` bigint DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_flashcards_created_by_user_id` (`created_by_user_id`),
  KEY `idx_flashcards_status_updated` (`content_status`,`updated_at`),
  KEY `fk_flashcards_revision_source` (`revision_source_id`),
  UNIQUE KEY `uk_flashcards_lesson` (`lesson_id`),
  CONSTRAINT `fk_flashcards_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`),
  CONSTRAINT `fk_flashcards_revision_source` FOREIGN KEY (`revision_source_id`) REFERENCES `flashcards` (`id`),
  CONSTRAINT `fk_flashcards_created_by_user` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_flashcards_hsk_level_range` CHECK (((`hsk_level` is null) or (`hsk_level` between 1 and 6))),
  CONSTRAINT `chk_flashcards_xp_reward_range` CHECK ((`xp_reward` between 0 and 1000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `flashcard_items` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `flashcard_id` bigint NOT NULL,
  `sort_order` int NOT NULL,
  `hanzi` varchar(100) NOT NULL,
  `pinyin` varchar(200) DEFAULT NULL,
  `meaning` varchar(200) NOT NULL,
  `example` varchar(200) DEFAULT NULL,
  `example_meaning` varchar(300) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_flashcard_items_flashcard` (`flashcard_id`,`sort_order`),
  CONSTRAINT `fk_flashcard_items_flashcard` FOREIGN KEY (`flashcard_id`) REFERENCES `flashcards` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `matching_games` (
  `hsk_level` int DEFAULT NULL,
  `xp_reward` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `created_by_user_id` bigint DEFAULT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `learning_stage` enum('GUIDED','INDEPENDENT','SCAFFOLDED') DEFAULT NULL,
  `lesson_id` bigint DEFAULT NULL,
  `revision_source_id` bigint DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_matching_games_created_by_user_id` (`created_by_user_id`),
  KEY `idx_matching_games_status_updated` (`content_status`,`updated_at`),
  KEY `fk_matching_games_revision_source` (`revision_source_id`),
  UNIQUE KEY `uk_matching_games_lesson` (`lesson_id`),
  CONSTRAINT `fk_matching_games_created_by_user` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_matching_games_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`),
  CONSTRAINT `fk_matching_games_revision_source` FOREIGN KEY (`revision_source_id`) REFERENCES `matching_games` (`id`),
  CONSTRAINT `chk_matching_games_hsk_level_range` CHECK (((`hsk_level` is null) or (`hsk_level` between 1 and 6))),
  CONSTRAINT `chk_matching_games_xp_reward_range` CHECK ((`xp_reward` between 0 and 1000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `matching_game_items` (
  `sort_order` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `matching_game_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `left_text` varchar(500) NOT NULL,
  `right_text` varchar(500) NOT NULL,
  `pinyin` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_matching_game_items_game_order` (`matching_game_id`,`sort_order`),
  CONSTRAINT `fk_matching_game_items_matching_game` FOREIGN KEY (`matching_game_id`) REFERENCES `matching_games` (`id`),
  CONSTRAINT `chk_matching_game_items_sort_order_range` CHECK ((`sort_order` between 0 and 10000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `tracing_exercises` (
  `hsk_level` int DEFAULT NULL,
  `xp_reward` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `created_by_user_id` bigint DEFAULT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `target_character` varchar(100) DEFAULT NULL,
  `title` varchar(200) NOT NULL,
  `meaning` varchar(700) DEFAULT NULL,
  `pinyin` varchar(400) DEFAULT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `learning_stage` enum('GUIDED','INDEPENDENT','SCAFFOLDED') DEFAULT NULL,
  `stroke_count` int DEFAULT NULL,
  `lesson_id` bigint DEFAULT NULL,
  `revision_source_id` bigint DEFAULT NULL,
  `character_strokes` varchar(100) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_tracing_exercises_created_by_user_id` (`created_by_user_id`),
  KEY `idx_tracing_exercises_status_updated` (`content_status`,`updated_at`),
  KEY `fk_tracing_exercises_revision_source` (`revision_source_id`),
  UNIQUE KEY `uk_tracing_exercises_lesson` (`lesson_id`),
  CONSTRAINT `fk_tracing_exercises_created_by_user` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_tracing_exercises_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`),
  CONSTRAINT `fk_tracing_exercises_revision_source` FOREIGN KEY (`revision_source_id`) REFERENCES `tracing_exercises` (`id`),
  CONSTRAINT `chk_tracing_exercises_hsk_level_range` CHECK (((`hsk_level` is null) or (`hsk_level` between 1 and 6))),
  CONSTRAINT `chk_tracing_exercises_xp_reward_range` CHECK ((`xp_reward` between 0 and 1000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `listening_exercises` (
  `hsk_level` int DEFAULT NULL,
  `xp_reward` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `created_by_user_id` bigint DEFAULT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `question_payload` longtext NOT NULL,
  `learning_stage` enum('GUIDED','INDEPENDENT','SCAFFOLDED') DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_listening_exercises_created_by_user_id` (`created_by_user_id`),
  KEY `idx_listening_exercises_status_updated` (`content_status`,`updated_at`),
  CONSTRAINT `fk_listening_exercises_created_by_user` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_listening_exercises_hsk_level_range` CHECK (((`hsk_level` is null) or (`hsk_level` between 1 and 6))),
  CONSTRAINT `chk_listening_exercises_xp_reward_range` CHECK ((`xp_reward` between 0 and 1000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `drag_drop_activities` (
  `hsk_level` int DEFAULT NULL,
  `xp_reward` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `created_by_user_id` bigint DEFAULT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `learning_stage` enum('GUIDED','INDEPENDENT','SCAFFOLDED') DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_drag_drop_activities_created_by_user_id` (`created_by_user_id`),
  KEY `idx_drag_drop_activities_status_updated` (`content_status`,`updated_at`),
  CONSTRAINT `fk_drag_drop_activities_created_by_user` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_drag_drop_activities_hsk_level_range` CHECK (((`hsk_level` is null) or (`hsk_level` between 1 and 6))),
  CONSTRAINT `chk_drag_drop_activities_xp_reward_range` CHECK ((`xp_reward` between 0 and 1000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `drag_drop_items` (
  `sort_order` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `drag_drop_activity_id` bigint NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `target_zone` varchar(200) NOT NULL,
  `drag_text` varchar(500) NOT NULL,
  `pinyin` varchar(255) DEFAULT NULL,
  `distractors` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_drag_drop_items_activity_order` (`drag_drop_activity_id`,`sort_order`),
  CONSTRAINT `fk_drag_drop_items_drag_drop_activity` FOREIGN KEY (`drag_drop_activity_id`) REFERENCES `drag_drop_activities` (`id`),
  CONSTRAINT `chk_drag_drop_items_sort_order_range` CHECK ((`sort_order` between 0 and 10000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `typing_exercises` (
  `hsk_level` int DEFAULT NULL,
  `xp_reward` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `created_by_user_id` bigint DEFAULT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `title` varchar(200) NOT NULL,
  `content_status` enum('ARCHIVED','DRAFT','PUBLISHED') NOT NULL,
  `learning_stage` enum('GUIDED','INDEPENDENT','SCAFFOLDED') DEFAULT NULL,
  `word_payload` longtext NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_typing_exercises_created_by_user_id` (`created_by_user_id`),
  KEY `idx_typing_exercises_status_updated` (`content_status`,`updated_at`),
  CONSTRAINT `fk_typing_exercises_created_by` FOREIGN KEY (`created_by_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_typing_exercises_hsk_level_range` CHECK (((`hsk_level` is null) or (`hsk_level` between 1 and 6))),
  CONSTRAINT `chk_typing_exercises_xp_reward_range` CHECK ((`xp_reward` between 0 and 1000))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `practice_answers` (
  `correct` bit(1) NOT NULL,
  `hint_used` bit(1) NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `student_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `item_ref` varchar(120) NOT NULL,
  `confidence` enum('GUESS','SURE') DEFAULT NULL,
  `practice_type` enum('DRAG_DROP','FLASHCARDS','LISTENING','MATCHING','TRACING','TYPING') NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_practice_answers_student_created` (`student_id`,`created_at`),
  KEY `idx_practice_answers_student_item_created` (`student_id`,`item_ref`,`created_at`),
  CONSTRAINT `fk_practice_answers_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `practice_completions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `student_id` bigint NOT NULL,
  `practice_type` enum('DRAG_DROP','FLASHCARDS','LISTENING','MATCHING','TRACING','TYPING') NOT NULL,
  `activity_id` bigint NOT NULL,
  `correct_count` int NOT NULL,
  `item_count` int NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_practice_completions_set` (`practice_type`,`activity_id`),
  KEY `idx_practice_completions_student_type_activity` (`student_id`,`practice_type`,`activity_id`),
  KEY `idx_practice_completions_created_at` (`created_at`),
  CONSTRAINT `fk_practice_completions_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- your_answer holds a selected sentence (100), a space and all distractors (255). last_reviewed_at moves a skipped
-- mistake back in the review queue without counting another wrong answer.
CREATE TABLE `learning_mistakes` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `student_id` bigint NOT NULL,
  `mistake_source` enum('LEARN','PRACTICE') NOT NULL,
  `item_ref` varchar(120) NOT NULL,
  `source_title` varchar(200) NOT NULL,
  `answer_kind` enum('BUILD','CHOICE') NOT NULL,
  `question_kind` enum('HANZI','LISTEN_BUILD','LISTEN_CHOOSE','MEANING','PINYIN','TRANSLATE_BUILD') DEFAULT NULL,
  `prompt` varchar(500) DEFAULT NULL,
  `hanzi` varchar(200) DEFAULT NULL,
  `pinyin` varchar(300) DEFAULT NULL,
  `meaning` varchar(300) DEFAULT NULL,
  `audio_text` varchar(200) DEFAULT NULL,
  `choices` text NOT NULL,
  `answer` varchar(300) NOT NULL,
  `explanation` varchar(500) DEFAULT NULL,
  `your_answer` varchar(356) DEFAULT NULL,
  `wrong_count` int NOT NULL,
  `last_wrong_at` datetime(6) NOT NULL,
  `cleared_at` datetime(6) DEFAULT NULL,
  `sure_wrong` bit(1) NOT NULL,
  `still_learning` bit(1) NOT NULL,
  `last_reviewed_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_learning_mistakes_student_item` (`student_id`,`item_ref`),
  KEY `idx_learning_mistakes_student_review_order` (`student_id`,`cleared_at`,`sure_wrong`,`last_wrong_at`,`id`),
  KEY `idx_learning_mistakes_cleared_student` (`cleared_at`,`student_id`),
  KEY `idx_mistake_rotation` (`student_id`,`cleared_at`,`last_reviewed_at`,`sure_wrong` DESC,`last_wrong_at`,`id`),
  CONSTRAINT `fk_learning_mistakes_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `served_hints` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `student_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `item_ref` varchar(120) NOT NULL,
  `run_id` varchar(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_served_hints_student_item` (`student_id`,`item_ref`,`created_at`),
  KEY `idx_served_hints_student_run` (`student_id`,`run_id`,`item_ref`),
  CONSTRAINT `fk_served_hints_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Progress and rewards

CREATE TABLE `badges` (
  `active` bit(1) NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `icon_key` varchar(100) DEFAULT NULL,
  `name` varchar(120) NOT NULL,
  `description` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_badges_name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `student_badges` (
  `awarded_at` datetime(6) NOT NULL,
  `badge_id` bigint NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `student_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_student_badges_student_badge` (`student_id`,`badge_id`),
  KEY `idx_student_badges_badge_id` (`badge_id`),
  CONSTRAINT `fk_student_badges_badge` FOREIGN KEY (`badge_id`) REFERENCES `badges` (`id`),
  CONSTRAINT `fk_student_badges_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `daily_streaks` (
  `best_streak` int NOT NULL,
  `current_streak` int NOT NULL,
  `last_learning_date` date DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `student_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `version` bigint NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_daily_streaks_student` (`student_id`),
  CONSTRAINT `fk_daily_streaks_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`),
  CONSTRAINT `chk_daily_streaks_best_not_less_current` CHECK ((`best_streak` >= `current_streak`)),
  CONSTRAINT `chk_daily_streaks_non_negative` CHECK (((`current_streak` >= 0) and (`best_streak` >= 0)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `points_transactions` (
  `points_delta` int NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `source_id` bigint DEFAULT NULL,
  `student_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `source_type` varchar(100) DEFAULT NULL,
  `reason` varchar(255) NOT NULL,
  `source_key` varchar(220) GENERATED ALWAYS AS ((case when ((`source_type` is not null) and (`source_id` is not null)) then concat(`source_type`,_utf8mb4'#',`source_id`) else NULL end)) STORED,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_points_transactions_student_source` (`student_id`,`source_key`),
  KEY `idx_points_transactions_created_at` (`created_at`),
  KEY `idx_points_transactions_student_created` (`student_id`,`created_at`),
  KEY `idx_points_transactions_student_source_pair` (`student_id`,`source_type`,`source_id`),
  CONSTRAINT `fk_points_transactions_student` FOREIGN KEY (`student_id`) REFERENCES `student_profiles` (`id`),
  CONSTRAINT `chk_points_transactions_source_pair` CHECK ((((`source_type` is null) and (`source_id` is null)) or ((`source_type` is not null) and (`source_id` is not null))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- AI settings, interactions and review

CREATE TABLE `ai_feature_configs` (
  `feature` enum('CHAT_TUTOR','XIAOMEI_CONVERSATION','QUIZ_GENERATOR','STORY_GENERATOR','LEARNING_PLAN','QUIZ_DRAFT','HANDWRITING_CHECK','PRONUNCIATION_CHECK','LIVE_VIDEO') NOT NULL,
  `source` enum('CUSTOM','DEFAULT','OFF') NOT NULL,
  `provider` varchar(40) DEFAULT NULL,
  `api_base_url` varchar(500) DEFAULT NULL,
  `model_name` varchar(120) DEFAULT NULL,
  `effort` varchar(10) DEFAULT NULL,
  `access_id` varchar(200) DEFAULT NULL,
  `app_id` varchar(20) DEFAULT NULL,
  `deployment_id` varchar(100) DEFAULT NULL,
  `secret_ciphertext` varchar(1024) DEFAULT NULL,
  `secret_hint` varchar(8) DEFAULT NULL,
  `version` bigint NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `updated_by_user_id` bigint DEFAULT NULL,
  PRIMARY KEY (`feature`),
  KEY `idx_ai_feature_configs_updated_by` (`updated_by_user_id`),
  CONSTRAINT `fk_ai_feature_configs_updated_by` FOREIGN KEY (`updated_by_user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `ai_chat_sessions` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `user_id` bigint NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ai_chat_sessions_user_id` (`user_id`),
  CONSTRAINT `fk_ai_chat_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Messages follow the order they were added in, even when application clocks disagree. A question and its answer are
-- added together, so one index serves the latest messages and the question before a reported answer.
CREATE TABLE `ai_chat_messages` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `session_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `sender_role` varchar(30) NOT NULL,
  `message_text` longtext NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ai_chat_messages_session_id` (`session_id`,`id`),
  CONSTRAINT `fk_ai_chat_messages_session` FOREIGN KEY (`session_id`) REFERENCES `ai_chat_sessions` (`id`),
  CONSTRAINT `chk_ai_chat_messages_sender_role` CHECK (((`sender_role` collate utf8mb4_bin) in (_utf8mb4'USER',_utf8mb4'ASSISTANT')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `ai_practice_checks` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `student_user_id` bigint NOT NULL,
  `lesson_id` bigint DEFAULT NULL,
  `check_type` enum('HANDWRITING','RECORDING') NOT NULL,
  `target_text` varchar(100) NOT NULL,
  `score` int NOT NULL,
  `headline` varchar(200) NOT NULL,
  `feedback` varchar(1000) DEFAULT NULL,
  `tips` varchar(2000) DEFAULT NULL,
  `deleted_at` datetime(6) DEFAULT NULL,
  `pronunciation` json DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ai_practice_checks_lesson_id` (`lesson_id`),
  KEY `idx_ai_practice_checks_student_deleted_created` (`student_user_id`,`deleted_at`,`created_at`,`id`),
  CONSTRAINT `fk_ai_practice_checks_lesson` FOREIGN KEY (`lesson_id`) REFERENCES `lessons` (`id`),
  CONSTRAINT `fk_ai_practice_checks_student_user` FOREIGN KEY (`student_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_ai_practice_checks_pronunciation` CHECK (((`check_type` = _utf8mb4'RECORDING') = (`pronunciation` is not null))),
  CONSTRAINT `chk_ai_practice_checks_scores` CHECK ((`score` between 0 and 100))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- item_ref names the answer, check, plan or text a report is about: it stays marked as reported, and a second report of
-- it finds the first. This is no foreign key: a report keeps its own copy of the text and outlives an item the learner
-- deletes.
CREATE TABLE `ai_response_reports` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `student_user_id` bigint NOT NULL,
  `reviewer_user_id` bigint DEFAULT NULL,
  `reviewed_at` datetime(6) DEFAULT NULL,
  `status` varchar(30) NOT NULL,
  `reason_category` varchar(40) NOT NULL,
  `feature_key` enum('CHAT_TUTOR','HINT','LEARNING_PLAN','PRACTICE_CHECK','QUIZ_DRAFT','QUIZ_GENERATOR','STORY_GENERATOR','XIAOMEI_CONVERSATION') NOT NULL,
  `description` varchar(1000) DEFAULT NULL,
  `reviewer_note` varchar(1000) DEFAULT NULL,
  `ai_response_snapshot` longtext,
  `prompt_snapshot` longtext,
  `item_ref` varchar(64) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_ai_response_reports_reviewer_user_id` (`reviewer_user_id`),
  KEY `idx_ai_response_reports_status_created_at` (`status`,`created_at`),
  KEY `idx_ai_response_reports_student_created` (`student_user_id`,`created_at`),
  KEY `idx_ai_response_reports_item` (`student_user_id`,`feature_key`,`item_ref`,`id`),
  CONSTRAINT `fk_ai_response_reports_reviewer_user_id` FOREIGN KEY (`reviewer_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_ai_response_reports_student_user_id` FOREIGN KEY (`student_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_ai_response_reports_reason_category` CHECK (((`reason_category` collate utf8mb4_bin) in (_utf8mb4'INCORRECT_CONTENT',_utf8mb4'UNCLEAR_EXPLANATION',_utf8mb4'INAPPROPRIATE_CONTENT',_utf8mb4'SCORE_SEEMS_WRONG',_utf8mb4'DOES_NOT_MATCH_INPUT',_utf8mb4'OTHER'))),
  CONSTRAINT `chk_ai_response_reports_review_consistency` CHECK (((((`status` collate utf8mb4_bin) = _utf8mb4'PENDING_REVIEW') and (`reviewed_at` is null)) or (((`status` collate utf8mb4_bin) in (_utf8mb4'RESOLVED',_utf8mb4'DISMISSED')) and (`reviewed_at` is not null)))),
  CONSTRAINT `chk_ai_response_reports_snapshot_source` CHECK ((`ai_response_snapshot` is not null)),
  CONSTRAINT `chk_ai_response_reports_status` CHECK (((`status` collate utf8mb4_bin) in (_utf8mb4'PENDING_REVIEW',_utf8mb4'RESOLVED',_utf8mb4'DISMISSED')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `ai_usage_logs` (
  `token_count` int DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `updated_at` datetime(6) NOT NULL,
  `user_id` bigint NOT NULL,
  `language_preference` varchar(20) DEFAULT NULL,
  `status` varchar(50) NOT NULL,
  `user_role` varchar(50) NOT NULL,
  `feature_key` enum('CHAT_TUTOR','HINT','LEARNING_PLAN','PRACTICE_CHECK','QUIZ_DRAFT','QUIZ_GENERATOR','STORY_GENERATOR','XIAOMEI_CONVERSATION') NOT NULL,
  `provider_name` varchar(100) DEFAULT NULL,
  `model_name` varchar(120) DEFAULT NULL,
  `input_summary` varchar(500) DEFAULT NULL,
  `output_summary` varchar(500) DEFAULT NULL,
  `error_summary` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ai_usage_logs_created_at` (`created_at`),
  KEY `idx_ai_usage_logs_status_created_at` (`status`,`created_at`),
  KEY `idx_ai_usage_logs_user_feature_created` (`user_id`,`feature_key`,`created_at`),
  KEY `idx_ai_usage_logs_feature_status` (`feature_key`,`status`),
  CONSTRAINT `fk_ai_usage_logs_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_ai_usage_logs_status` CHECK (((`status` collate utf8mb4_bin) in (_utf8mb4'SUCCESS',_utf8mb4'FAILED',_utf8mb4'UNAVAILABLE')))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `ai_usage_quota_counters` (
  `created_at` datetime(6) NOT NULL,
  `day_count` int NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `minute_count` int NOT NULL,
  `minute_started_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `usage_day` date NOT NULL,
  `user_id` bigint NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ai_usage_quota_counters_user` (`user_id`),
  CONSTRAINT `fk_ai_usage_quota_counters_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_ai_usage_quota_counters_day_count` CHECK ((`day_count` >= 0)),
  CONSTRAINT `chk_ai_usage_quota_counters_minute_count` CHECK ((`minute_count` >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- goal_fingerprint identifies a forgotten goal even after a rename hides its title.
CREATE TABLE `xiaomei_memory_notes` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `student_user_id` bigint NOT NULL,
  `note_text` varchar(80) DEFAULT NULL,
  `plan_reason` enum('EVERYDAY','JUST_FOR_ME','OTHER','STUDY','TRAVEL','WORK') DEFAULT NULL,
  `forgotten_at` datetime(6) DEFAULT NULL,
  `goal_fingerprint` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_xiaomei_memory_notes_student` (`student_user_id`,`forgotten_at`),
  CONSTRAINT `fk_xiaomei_memory_notes_student_user` FOREIGN KEY (`student_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_xiaomei_memory_notes_content` CHECK (((`note_text` is not null) or (`plan_reason` is not null)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Support, operation receipts and notifications

CREATE TABLE `support_request_numbers` (
  `id` int NOT NULL,
  `next_number` bigint NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- waiting_since keeps a request's place in the queue until it is answered, whatever else changes it (an undone close, a
-- reply that could not be delivered, something the requester adds).
CREATE TABLE `support_requests` (
  `closes_at` datetime(6) DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `last_support_reply_at` datetime(6) DEFAULT NULL,
  `request_number` int NOT NULL,
  `requester_user_id` bigint DEFAULT NULL,
  `solved_at` datetime(6) DEFAULT NULL,
  `updated_at` datetime(6) NOT NULL,
  `requester_email` varchar(150) NOT NULL,
  `subject` varchar(150) NOT NULL,
  `requester_role` enum('STUDENT','VISITOR') NOT NULL,
  `request_topic` enum('ACCOUNT','AI_HELPER','CLASSES','LEARNING','OTHER','SAFETY') NOT NULL,
  `request_status` enum('ANSWERED','OPEN','SOLVED') NOT NULL,
  `closed_by` enum('AUTO','REQUESTER','SUPPORT') DEFAULT NULL,
  `requester_language` varchar(10) DEFAULT NULL,
  `waiting_since` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_support_requests_number` (`request_number`),
  KEY `idx_support_requests_requester_created` (`requester_user_id`,`created_at`),
  KEY `idx_support_requests_status_closes` (`request_status`,`closes_at`),
  KEY `idx_support_requests_status_updated` (`request_status`,`updated_at`,`id`),
  KEY `idx_support_requests_status_solved` (`request_status`,`solved_at`,`id`),
  KEY `idx_support_requests_requester_email` (`requester_email`),
  KEY `idx_support_requests_status_waiting` (`request_status`,`waiting_since`,`id`),
  CONSTRAINT `fk_support_requests_requester` FOREIGN KEY (`requester_user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Messages follow the order they were added in, even when application clocks disagree.
CREATE TABLE `support_messages` (
  `attachment_file_id` bigint DEFAULT NULL,
  `author_user_id` bigint DEFAULT NULL,
  `created_at` datetime(6) NOT NULL,
  `from_support` bit(1) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `request_id` bigint NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `body` varchar(4000) NOT NULL,
  `delivery_status` enum('PENDING','ACCEPTED','UNCONFIRMED','IN_APP') DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_support_messages_author` (`author_user_id`),
  KEY `fk_support_messages_attachment` (`attachment_file_id`),
  KEY `idx_support_messages_request_id` (`request_id`,`id`),
  CONSTRAINT `fk_support_messages_attachment` FOREIGN KEY (`attachment_file_id`) REFERENCES `uploaded_files` (`id`),
  CONSTRAINT `fk_support_messages_author` FOREIGN KEY (`author_user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_support_messages_request` FOREIGN KEY (`request_id`) REFERENCES `support_requests` (`id`),
  CONSTRAINT `chk_support_messages_delivery_status` CHECK ((((`from_support` = 1) and (`delivery_status` is not null)) or ((`from_support` = 0) and (`delivery_status` is null))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `operation_receipts` (
  `operation_id` char(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `actor_user_id` bigint DEFAULT NULL,
  `request_hash` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `result_json` json DEFAULT NULL,
  `started_at` datetime(6) DEFAULT NULL,
  `support_request_id` bigint DEFAULT NULL,
  PRIMARY KEY (`operation_id`),
  KEY `idx_operation_receipts_actor` (`actor_user_id`),
  KEY `idx_operation_receipts_support` (`support_request_id`),
  CONSTRAINT `fk_operation_receipts_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_operation_receipts_support` FOREIGN KEY (`support_request_id`) REFERENCES `support_requests` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE `notifications` (
  `created_at` datetime(6) NOT NULL,
  `id` bigint NOT NULL AUTO_INCREMENT,
  `read_at` datetime(6) DEFAULT NULL,
  `target_id` bigint DEFAULT NULL,
  `updated_at` datetime(6) NOT NULL,
  `user_id` bigint NOT NULL,
  `target_type` varchar(50) DEFAULT NULL,
  `title` varchar(200) NOT NULL,
  `target_path` varchar(255) DEFAULT NULL,
  `message` longtext NOT NULL,
  `notification_status` enum('READ','UNREAD') NOT NULL,
  `notification_type` enum('ADMIN_TASK','AI_REPORT_REVIEW','DAILY_GOAL_REMINDER','LESSON_UPDATED','MISTAKES_TO_REVIEW','NEW_PRACTICE_SET','RANK_REACHED','SUPPORT_REQUEST','SYSTEM') NOT NULL,
  `read_undoable` bit(1) NOT NULL DEFAULT b'0',
  PRIMARY KEY (`id`),
  KEY `idx_notifications_user_created_id` (`user_id`,`created_at`,`id`),
  KEY `idx_notifications_user_status_created_id` (`user_id`,`notification_status`,`created_at`,`id`),
  KEY `idx_notifications_target` (`target_type`,`target_id`),
  CONSTRAINT `fk_notifications_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  CONSTRAINT `chk_notification_undo_read` CHECK ((`read_undoable` = b'0' OR `notification_status` = 'READ')),
  CONSTRAINT `chk_notifications_read_state` CHECK ((((`notification_status` = _utf8mb4'UNREAD') and (`read_at` is null)) or ((`notification_status` = _utf8mb4'READ') and (`read_at` is not null))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
