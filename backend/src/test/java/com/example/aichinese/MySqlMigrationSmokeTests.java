package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

import com.example.aichinese.support.MySqlSchema;

/** The real MySQL schema, mappings and reference data, isolated from the persistent application database. */
@SpringBootTest
@ActiveProfiles("test")
class MySqlMigrationSmokeTests {

    @Autowired
    private Flyway flyway;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void buildsTheSchemaWithItsReferenceData() {
        assertThat(Arrays.stream(flyway.info().applied()).map(migration -> migration.getVersion().getVersion()))
                .containsExactly("1", "2", "3", "4", "5", "6", "7");
        assertThat(flyway.info().pending()).isEmpty();
        assertThat(count("""
                select count(*) from information_schema.columns
                where table_schema = database() and table_name = 'notifications'
                  and column_name = 'read_undoable' and is_nullable = 'NO' and column_type = 'bit(1)'
                """)).isOne();
        assertThat(count("select next_number from support_request_numbers where id = 1"))
                .isGreaterThanOrEqualTo(1000L);
        // Learners and admins.
        assertThat(jdbcTemplate.queryForList("select name from roles order by name", String.class))
                .containsExactly("ADMIN", "STUDENT");
        assertThat(jdbcTemplate.queryForList("select name from learning_categories order by sort_order", String.class))
                .containsExactly("Travel", "Work and career", "Study or exchange", "Daily life", "Personal interest");
        assertThat(jdbcTemplate.queryForList("select name from badges order by name", String.class))
                .containsExactlyInAnyOrder(
                        "10-day Streak", "300 XP", "First Steps", "Lesson Finisher", "Quiz Star", "Streak Explorer",
                        "Unit Champion", "XP Starter");
    }

    @Test
    void storesChineseAndPinyinInUtf8mb4() {
        assertThat(count("""
                select count(*) from information_schema.tables
                where table_schema = database() and table_type = 'BASE TABLE'
                  and table_name <> 'flyway_schema_history'
                  and (table_collation is null or table_collation <> 'utf8mb4_0900_ai_ci')
                """)).isZero();
        // The JDBC connection transfers Chinese characters and tone-marked Pinyin without loss.
        assertThat(jdbcTemplate.queryForObject("select convert('你好 nǐ hǎo' using utf8mb4)", String.class))
                .isEqualTo("你好 nǐ hǎo");
    }

    /**
     * Constraints the data depends on and indexes of the hot paths: Hibernate validation does not read them, so the
     * built schema is checked directly. {@link #enforcesDatabaseConstraintsAndColumnContracts()} covers the constraints
     * missing from this list.
     */
    @Test
    void keepsIntegrityConstraintsAndHotPathIndexes() {
        assertThat(jdbcTemplate.queryForList(
                "select constraint_name from information_schema.table_constraints where table_schema = database()",
                String.class))
                .contains(
                        "uk_lesson_progress_student_lesson",
                        "uk_daily_streaks_student",
                        "uk_points_transactions_student_source",
                        "uk_password_reset_tokens_active_user",
                        "uk_refresh_tokens_token_hash",
                        "uk_ai_usage_quota_counters_user",
                        "uk_quiz_attempt_answers_attempt_question",
                        "uk_flashcards_lesson",
                        "uk_matching_games_lesson",
                        "uk_tracing_exercises_lesson",
                        "uk_quizzes_lesson",
                        "uk_password_reset_tokens_token_hash",
                        "chk_ai_response_reports_status",
                        "chk_ai_response_reports_review_consistency",
                        "chk_ai_response_reports_snapshot_source",
                        "fk_learn_questions_source_unit");
        // An admin's saved AI provider settings outlive the admin account that saved them.
        assertThat(jdbcTemplate.queryForObject("""
                select delete_rule from information_schema.referential_constraints
                where constraint_schema = database() and constraint_name = 'fk_ai_feature_configs_updated_by'
                """, String.class)).isEqualTo("SET NULL");
        assertThat(jdbcTemplate.queryForList("""
                select column_name from information_schema.columns
                where table_schema = database() and table_name = 'ai_feature_configs'
                """, String.class))
                .containsExactlyInAnyOrder("feature", "source", "provider", "api_base_url", "model_name", "effort",
                        "access_id", "app_id", "deployment_id", "secret_ciphertext", "secret_hint", "version",
                        "created_at", "updated_at", "updated_by_user_id");
        assertThat(jdbcTemplate.queryForList(
                "select index_name from information_schema.statistics where table_schema = database()",
                String.class))
                .contains(
                        "idx_audit_logs_target_created",
                        "idx_ai_response_reports_student_created",
                        "idx_notifications_user_created_id",
                        "idx_notifications_user_status_created_id",
                        // The status lists of each content table.
                        "idx_course_packages_status_updated",
                        "idx_lessons_status_updated",
                        "idx_flashcards_status_updated",
                        "idx_matching_games_status_updated",
                        "idx_listening_exercises_status_updated",
                        "idx_tracing_exercises_status_updated",
                        "idx_drag_drop_activities_status_updated",
                        "idx_typing_exercises_status_updated",
                        // Hot-path lookup, queue, and analytics indexes.
                        "idx_notifications_target",
                        "idx_practice_answers_student_item_created",
                        "idx_practice_completions_student_type_activity",
                        "idx_practice_completions_created_at",
                        "idx_lesson_progress_completed_at",
                        "idx_lesson_progress_last_accessed",
                        "idx_points_transactions_student_source_pair",
                        "idx_learning_mistakes_student_review_order",
                        "idx_learning_mistakes_cleared_student",
                        "idx_learn_lesson_completions_first_completed",
                        "idx_learn_lesson_completions_last_completed",
                        "idx_learn_lesson_completions_student_first",
                        "idx_quiz_attempts_student_quiz_submitted",
                        "idx_ai_practice_checks_student_deleted_created",
                        "idx_support_requests_status_solved",
                        "idx_support_requests_status_waiting",
                        "idx_support_requests_requester_email",
                        "idx_ai_usage_logs_feature_status",
                        "idx_refresh_tokens_family_active",
                        "idx_refresh_tokens_user_revoked",
                        "idx_refresh_tokens_expires_at",
                        "idx_operation_receipts_created_at",
                        "idx_practice_answers_created_student",
                        "idx_ai_chat_sessions_user_id")
                .doesNotContain("idx_ai_chat_messages_session_role_id", "idx_ai_chat_messages_session_created",
                        "idx_support_messages_request_created");
        // A practice check keeps its overall score; a recording's measurements are in its pronunciation JSON.
        assertThat(jdbcTemplate.queryForList("""
                select column_name from information_schema.columns
                where table_schema = database() and table_name = 'ai_practice_checks'
                """, String.class))
                .containsExactlyInAnyOrder("id", "created_at", "updated_at", "student_user_id", "lesson_id", "check_type",
                        "target_text", "score", "headline", "feedback", "tips", "deleted_at", "pronunciation");
        // Support requests come from learners and visitors, about the topics the forms offer.
        assertThat(supportRequestColumnType("requester_role")).isEqualTo("enum('STUDENT','VISITOR')");
        assertThat(supportRequestColumnType("request_topic"))
                .isEqualTo("enum('ACCOUNT','AI_HELPER','CLASSES','LEARNING','OTHER','SAFETY')");
        // A quiz always has its lesson.
        assertThat(count("""
                select count(*) from information_schema.columns
                where table_schema = database() and is_nullable = 'YES'
                  and table_name = 'quizzes' and column_name = 'lesson_id'
                """)).isZero();

        // Composite covering index column orders.
        assertThat(indexColumns("level_check_questions", "idx_level_check_questions_pick"))
                .containsExactly("publish_status", "mandarin_level", "difficulty", "skill", "id");
        assertThat(jdbcTemplate.queryForList("""
                select concat(column_name, ':', collation) from information_schema.statistics
                where table_schema = database() and table_name = 'learning_mistakes' and index_name = 'idx_mistake_rotation'
                order by seq_in_index
                """, String.class)).containsExactly(
                        "student_id:A", "cleared_at:A", "last_reviewed_at:A", "sure_wrong:D", "last_wrong_at:A", "id:A");
        assertThat(indexColumns("learning_mistakes", "idx_learning_mistakes_item_cleared"))
                .containsExactly("item_ref", "cleared_at");
        assertThat(indexColumns("ai_chat_messages", "idx_ai_chat_messages_session_id"))
                .containsExactly("session_id", "id");
        assertThat(indexColumns("support_messages", "idx_support_messages_request_id"))
                .containsExactly("request_id", "id");
        assertThat(indexColumns("admin_invites", "idx_admin_invites_pending"))
                .containsExactly("accepted_at", "cancelled_at", "expires_at");
        assertThat(indexColumns("ai_response_reports", "idx_ai_response_reports_item"))
                .containsExactly("student_user_id", "feature_key", "item_ref", "id");
        assertThat(indexColumns("served_hints", "idx_served_hints_student_run"))
                .containsExactly("student_id", "run_id", "item_ref");
        assertThat(indexColumns("drag_drop_items", "idx_drag_drop_items_activity_order"))
                .containsExactly("drag_drop_activity_id", "sort_order");
        assertThat(indexColumns("matching_game_items", "idx_matching_game_items_game_order"))
                .containsExactly("matching_game_id", "sort_order");
        assertThat(indexColumns("quiz_questions", "idx_quiz_questions_quiz_order"))
                .containsExactly("quiz_id", "sort_order");
        assertThat(indexColumns("quiz_options", "idx_quiz_options_question_order"))
                .containsExactly("question_id", "sort_order");
        assertThat(indexColumns("email_change_tokens", "idx_email_change_tokens_user_open"))
                .containsExactly("user_id", "used_at", "expires_at");
    }

    /**
     * Exercises live MySQL enforcement of the baseline's CHECK constraints, generated unique keys, foreign keys,
     * widened numeric/string types, and JSON columns against an isolated fresh Flyway database.
     */
    @Test
    void enforcesDatabaseConstraintsAndColumnContracts() {
        LocalDateTime at = LocalDateTime.of(2026, 10, 3, 9, 30);
        LocalDateTime expires = at.plusDays(7);
        // "_schema_check" matches the database name provisioned for the least-privilege MySQL test user.
        try (MySqlSchema schema = MySqlSchema.recreate("_schema_check")) {
            JdbcTemplate jdbc = schema.jdbc();
            Flyway baseline = Flyway.configure().dataSource(schema.dataSource()).load();
            assertThat(baseline.migrate().migrationsExecuted).isEqualTo(7);
            assertThat(jdbc.queryForObject("select @@session.foreign_key_checks", Integer.class)).isOne();
            seedLearner(jdbc, at);
            assertNotificationConstraints(jdbc, at);
            baseline.validate();
            assertThat(baseline.migrate().migrationsExecuted).isZero();
            assertThat(jdbc.queryForObject("select count(*) from notifications where read_undoable", Long.class))
                    .isOne();
            assertColumnWidth(jdbc, "password_reset_tokens", "token_hash", 64);
            assertColumnWidth(jdbc, "tracing_exercises", "pinyin", 400);
            assertColumnWidth(jdbc, "tracing_exercises", "meaning", 700);
            assertColumnWidth(jdbc, "learning_mistakes", "your_answer", 356);
            assertAdminInviteConstraints(jdbc, at, expires);
            assertCourseAndQuizConstraints(jdbc, at);
            assertAiTableConstraints(jdbc, at);
            assertSupportMessageConstraints(jdbc, at);
        }
    }

    /** A database of the first release gets the new schema and the corrected texts. Other wording stays as it is. */
    @Test
    void upgradesAnInstallationOfTheFirstRelease() {
        LocalDateTime at = LocalDateTime.of(2026, 12, 1, 9, 30);
        try (MySqlSchema schema = MySqlSchema.recreate("_schema_check")) {
            JdbcTemplate jdbc = schema.jdbc();
            assertThat(Flyway.configure().dataSource(schema.dataSource()).target("1").load().migrate().migrationsExecuted).isOne();
            seedLearner(jdbc, at);
            seedSuppliedTexts(jdbc, at);
            jdbc.update("insert into badges (id, name, active, created_at, updated_at) values (1, 'First Steps', b'1', ?, ?)", at, at);
            jdbc.update("insert into operation_receipts (operation_id, actor_user_id, request_hash) values (uuid(), 1, repeat('0', 64))");

            Flyway current = Flyway.configure().dataSource(schema.dataSource()).load();
            assertThat(current.migrate().migrationsExecuted).isEqualTo(6);
            current.validate();

            String corrected = "[{\"text\":\"may (permission)\"},{\"text\":\"can (able to now)\"},{\"text\":\"to help\"}]";
            for (String table : List.of("learn_questions", "learning_mistakes")) {
                assertThat(jdbc.queryForList("select concat_ws('|', meaning, choices, answer, explanation) from " + table
                        + " order by id", String.class)).as(table).containsExactly(
                                "may (permission)|" + corrected + "|may (permission)|可以 (kěyǐ) means “may (permission)”.",
                                "can|[{\"text\":\"can\"}]|can|My own note");
            }
            assertThat(jdbc.queryForList("select right_text from matching_game_items order by id", String.class))
                    .containsExactly("stop the car", "receipt", "invoice");
            assertThat(jdbc.queryForList("select option_text from quiz_options order by id", String.class))
                    .containsExactly("stop the car", "receipt", "invoice");
            assertThat(jdbc.queryForList("select explanation from quiz_questions order by id", String.class))
                    .containsExactly("发票 (fāpiào) — receipt", "An invoice asks for payment.");
            assertThat(jdbc.queryForList("select explanation from level_check_options order by id", String.class))
                    .containsExactly("The first syllable ends in -ng: míng, then a light zi", "Listen again");
            // Receipts of the first release have no time of their own. They are kept from the upgrade on.
            assertThat(jdbc.queryForObject("select created_at > now() - interval 1 minute from operation_receipts", Boolean.class))
                    .isTrue();
            assertThat(jdbc.queryForObject("select name from badges", String.class)).isEqualTo("First Steps");
        }
    }

    /** Each supplied text in its old wording, followed by a similar one that somebody else wrote. */
    private static void seedSuppliedTexts(JdbcTemplate jdbc, LocalDateTime at) {
        jdbc.update("""
                insert into learn_units (id, position, path_level, title, title_zh, hsk_level, icon_key, publish_status,
                    created_at, updated_at)
                values (1, 1, 1, 'Asking', '请问', 1, 'route', 'PUBLISHED', ?, ?)
                """, at, at);
        jdbc.update("""
                insert into learn_lessons (id, unit_id, position, title, lesson_kind, minutes, xp_reward, created_at, updated_at)
                values (1, 1, 1, 'May I', 'LESSON', 5, 10, ?, ?)
                """, at, at);
        String choices = "[{\"text\":\"may, can\"},{\"text\":\"can (able to now)\"},{\"text\":\"to help\"}]";
        jdbc.update("""
                insert into learn_questions (id, lesson_id, position, question_kind, hanzi, meaning, choices, answer,
                    explanation, created_at, updated_at)
                values (1, 1, 1, 'MEANING', '可以', 'may, can', ?, 'may, can', '可以 (kěyǐ) means “may, can”.', ?, ?),
                       (2, 1, 2, 'MEANING', '能', 'can', '[{"text":"can"}]', 'can', 'My own note', ?, ?)
                """, choices, at, at, at, at);
        jdbc.update("""
                insert into learning_mistakes (id, student_id, mistake_source, item_ref, source_title, answer_kind,
                    question_kind, hanzi, meaning, choices, answer, explanation, wrong_count, last_wrong_at, sure_wrong,
                    still_learning, created_at, updated_at)
                select id, 1, 'LEARN', concat('LEARN#', id), 'May I', 'CHOICE', question_kind, hanzi, meaning, choices, answer,
                    explanation, 1, ?, b'0', b'0', ?, ? from learn_questions
                """, at, at, at);
        jdbc.update("""
                insert into course_packages (id, created_at, updated_at, title, content_status)
                values (1, ?, ?, 'Taxi', 'PUBLISHED')
                """, at, at);
        jdbc.update("""
                insert into learning_modules (id, created_at, updated_at, title, course_package_id, sort_order)
                values (1, ?, ?, 'Unit 1', 1, 1)
                """, at, at);
        jdbc.update("""
                insert into lessons (id, module_id, created_at, updated_at, title, content_status, unit_position)
                values (1, 1, ?, ?, 'Take a taxi', 'PUBLISHED', 1), (2, 1, ?, ?, 'Office', 'PUBLISHED', 2)
                """, at, at, at, at);
        jdbc.update("""
                insert into matching_games (id, lesson_id, title, content_status, xp_reward, created_at, updated_at)
                values (1, 1, 'Match', 'PUBLISHED', 0, ?, ?), (2, 2, 'Match', 'PUBLISHED', 0, ?, ?)
                """, at, at, at, at);
        jdbc.update("""
                insert into matching_game_items (id, matching_game_id, sort_order, left_text, right_text, created_at, updated_at)
                values (1, 1, 1, '停车', 'stop the car', ?, ?), (2, 1, 2, '发票', 'invoice', ?, ?), (3, 2, 1, '发票', 'invoice', ?, ?)
                """, at, at, at, at, at, at);
        jdbc.update("""
                insert into quizzes (id, lesson_id, title, content_status, hints_allowed, created_at, updated_at)
                values (1, 1, 'Quiz', 'PUBLISHED', b'0', ?, ?), (2, 2, 'Quiz', 'PUBLISHED', b'0', ?, ?)
                """, at, at, at, at);
        jdbc.update("""
                insert into quiz_questions (id, quiz_id, points, sort_order, question_type, question_text, explanation,
                    ai_draft, created_at, updated_at)
                values (1, 1, 1, 1, 'CHOOSE_PINYIN', 'Which pinyin matches “发票”?', '发票 (fāpiào) — invoice', b'0', ?, ?),
                       (2, 2, 1, 1, 'MULTIPLE_CHOICE', 'Which asks for payment?', 'An invoice asks for payment.', b'0', ?, ?)
                """, at, at, at, at);
        jdbc.update("""
                insert into quiz_options (id, question_id, option_text, correct_option, sort_order, created_at, updated_at)
                values (1, 1, 'stop the car', b'1', 1, ?, ?), (2, 1, 'invoice', b'0', 2, ?, ?), (3, 2, 'invoice', b'1', 1, ?, ?)
                """, at, at, at, at, at, at);
        jdbc.update("""
                insert into level_check_questions (id, prompt, hanzi, skill, difficulty, mandarin_level, publish_status,
                    answered_count, correct_count, created_at, updated_at)
                values (1, 'Choose the pinyin for 名字', '名字', 'PINYIN', 'MEDIUM', 'BEGINNER_1', 'PUBLISHED', 0, 0, ?, ?)
                """, at, at);
        jdbc.update("""
                insert into level_check_options (id, question_id, position, option_text, correct, explanation, created_at, updated_at)
                values (1, 1, 1, 'mǐnzì', b'0', 'Check the tones: míng, then a light zi', ?, ?),
                       (2, 1, 2, 'mǐnzì', b'0', 'Listen again', ?, ?)
                """, at, at, at, at);
    }

    private static void assertColumnWidth(JdbcTemplate jdbc, String table, String column, int expected) {
        assertThat(jdbc.queryForObject("""
                select character_maximum_length from information_schema.columns
                where table_schema = database() and table_name = ? and column_name = ?
                """, Integer.class, table, column)).as("%s.%s", table, column).isEqualTo(expected);
    }

    private static void seedLearner(JdbcTemplate jdbc, LocalDateTime at) {
        jdbc.update("""
                insert into users (id, active, created_at, updated_at, display_name, email, password_hash, session_version,
                    notify_review_queues)
                values (1, b'1', ?, ?, 'Learner', 'learner@example.com', 'x', 0, b'1')
                """, at, at);
        jdbc.update("""
                insert into student_profiles (id, total_points, created_at, updated_at, user_id, daily_goal_xp, hint_mode,
                    plan_setup_state, plan_skip_revision)
                values (1, 0, ?, ?, 1, 20, 'AUTOMATIC', 'COMPLETED', 0)
                """, at, at);
    }

    private static void assertNotificationConstraints(JdbcTemplate jdbc, LocalDateTime at) {
        jdbc.update("""
                insert into notifications (id, user_id, created_at, updated_at, notification_type, notification_status,
                    title, message)
                values (1, 1, ?, ?, 'SYSTEM', 'UNREAD', 'Update', 'New lesson')
                """, at, at);
        assertThat(jdbc.queryForObject("select read_undoable from notifications where id = 1", Boolean.class))
                .isFalse();
        assertRejected(jdbc, "chk_notification_undo_read",
                "update notifications set read_undoable = b'1' where id = 1");
        assertRejected(jdbc, "chk_notifications_read_state",
                "update notifications set notification_status = 'READ' where id = 1");
        assertThat(jdbc.update("""
                update notifications set notification_status = 'READ', read_at = ?, read_undoable = b'1' where id = 1
                """, at)).isOne();
    }

    private static void assertAdminInviteConstraints(JdbcTemplate jdbc, LocalDateTime at, LocalDateTime expires) {
        // admin_invites: generated unaccepted_email unique key and accepted/cancelled mutual exclusion.
        jdbc.update("""
                insert into admin_invites (id, email, token_hash, expires_at, accepted_at, created_at, updated_at)
                values (1, 'dup@example.com', 'hash-accepted-1', ?, ?, ?, ?),
                       (2, 'dup@example.com', 'hash-accepted-2', ?, ?, ?, ?),
                       (3, 'dup@example.com', 'hash-open-1', ?, null, ?, ?)
                """, expires, at, at, at, expires, at, at, at, expires, at, at);
        assertThat(jdbc.queryForList("select unaccepted_email from admin_invites order by id", String.class))
                .containsExactly(null, null, "dup@example.com");
        assertRejected(jdbc, "uk_admin_invites_unaccepted_email", """
                insert into admin_invites (id, email, token_hash, expires_at, accepted_at, created_at, updated_at)
                values (4, 'dup@example.com', 'hash-open-2', ?, null, ?, ?)
                """, expires, at, at);
        assertRejected(jdbc, "chk_admin_invites_not_accepted_and_cancelled", """
                insert into admin_invites (id, email, token_hash, expires_at, accepted_at, cancelled_at, created_at, updated_at)
                values (5, 'both@example.com', 'hash-both', ?, ?, ?, ?, ?)
                """, expires, at, at, at, at);
    }

    private static void assertCourseAndQuizConstraints(JdbcTemplate jdbc, LocalDateTime at) {
        // Unit order is unique within each class. Every unit must have a valid class.
        jdbc.update("""
                insert into course_packages (id, created_at, updated_at, title, content_status)
                values (1, ?, ?, 'Travel Class', 'PUBLISHED'), (2, ?, ?, 'Work Class', 'DRAFT')
                """, at, at, at, at);
        String insertUnit = """
                insert into learning_modules (id, created_at, updated_at, title, course_package_id, sort_order)
                values (?, ?, ?, 'Unit 1', ?, ?)
                """;
        jdbc.update(insertUnit, 10, at, at, 1, 1);
        jdbc.update(insertUnit, 11, at, at, 2, 1);
        assertRejected(jdbc, "uk_learning_modules_class_order", insertUnit, 12, at, at, 1, 1);
        assertRejected(jdbc, "fk_learning_modules_class", insertUnit, 12, at, at, 998, 1);
        assertRejected(jdbc, "chk_learning_modules_order", insertUnit, 12, at, at, 1, 0);
        // An archived class records when; any other class has no archive time.
        assertRejected(jdbc, "chk_course_packages_archived_at", """
                insert into course_packages (id, created_at, updated_at, title, content_status)
                values (3, ?, ?, 'Archived Class', 'ARCHIVED')
                """, at, at);
        assertRejected(jdbc, "chk_course_packages_archived_at", """
                insert into course_packages (id, created_at, updated_at, title, content_status, archived_at)
                values (4, ?, ?, 'Draft Class', 'DRAFT', ?)
                """, at, at, at);

        // lessons: unique working-copy revision per published lesson while allowing multiple NULLs.
        jdbc.update("""
                insert into lessons (id, module_id, created_at, updated_at, title, content_status, unit_position,
                    revision_of_lesson_id)
                values (10, 10, ?, ?, 'Published Lesson', 'PUBLISHED', 1, null),
                       (11, 10, ?, ?, 'Second Published Lesson', 'PUBLISHED', 2, null),
                       (12, 10, ?, ?, 'Working Copy', 'DRAFT', 1, 10)
                """, at, at, at, at, at, at);
        assertRejected(jdbc, "uk_lessons_revision_of", """
                insert into lessons (id, module_id, created_at, updated_at, title, content_status, unit_position,
                    revision_of_lesson_id)
                values (13, 10, ?, ?, 'Duplicate Revision', 'DRAFT', 1, 10)
                """, at, at);
        // An archived lesson records the status it is restored to; any other lesson has none.
        assertRejected(jdbc, "chk_lessons_status_before_archive", """
                insert into lessons (id, module_id, created_at, updated_at, title, content_status, unit_position)
                values (14, 10, ?, ?, 'Archived Lesson', 'ARCHIVED', 3)
                """, at, at);
        assertRejected(jdbc, "chk_lessons_status_before_archive", """
                insert into lessons (id, module_id, created_at, updated_at, title, content_status, unit_position,
                    status_before_archive)
                values (15, 10, ?, ?, 'Draft Lesson', 'DRAFT', 4, 'PUBLISHED')
                """, at, at);

        // A replacement is allowed once the current video retires. Multiple retired videos can retain progress.
        String insertVideo = """
                insert into recorded_lesson_videos (lesson_id, created_at, updated_at, active, title, source_type, external_video_url)
                values (10, ?, ?, ?, 'Greetings', 'EXTERNAL_URL', 'https://example.com/video')
                """;
        jdbc.update(insertVideo, at, at, true);
        assertRejected(jdbc, "uk_recorded_videos_active_lesson", insertVideo, at, at, true);
        jdbc.update("update recorded_lesson_videos set active = false where lesson_id = 10");
        jdbc.update(insertVideo, at, at, false);
        jdbc.update(insertVideo, at, at, true);

        // quizzes, case-sensitive question_type check, and 64-bit quiz_attempts score bounds.
        jdbc.update("""
                insert into quizzes (id, created_at, updated_at, lesson_id, title, content_status, hints_allowed)
                values (1, ?, ?, 10, 'Lesson Quiz', 'PUBLISHED', b'0')
                """, at, at);
        jdbc.update("""
                insert into quiz_questions (id, quiz_id, points, sort_order, question_type, question_text, ai_draft, created_at,
                    updated_at)
                values (1, 1, 5, 1, 'MULTIPLE_CHOICE', 'A', b'0', ?, ?)
                """, at, at);
        assertRejected(jdbc, "chk_quiz_questions_question_type", """
                insert into quiz_questions (id, quiz_id, points, sort_order, question_type, question_text, ai_draft, created_at,
                    updated_at)
                values (2, 1, 5, 2, 'true_false', 'B', b'0', ?, ?)
                """, at, at);

        jdbc.update("""
                insert into quiz_attempts (id, quiz_id, student_id, submitted, score, max_score, completed_at, created_at, updated_at)
                values (1, 1, 1, b'1', 5200000000, 5200000000, ?, ?, ?)
                """, at, at, at);
        assertThat(jdbc.queryForObject("select score from quiz_attempts where id = 1", Long.class))
                .isEqualTo(5_200_000_000L);
        assertRejected(jdbc, "chk_quiz_attempts_wide_score_bounds", """
                insert into quiz_attempts (id, quiz_id, student_id, submitted, score, max_score, completed_at, created_at, updated_at)
                values (2, 1, 1, b'1', 10, 5, ?, ?, ?)
                """, at, at, at);

        // served_hints: every hint names its run.
        jdbc.update("""
                insert into served_hints (created_at, updated_at, student_id, item_ref, run_id)
                values (?, ?, 1, 'LESSON#1#2', '01234567-89ab-cdef-0123-456789abcdef')
                """, at, at);
        assertRejected(jdbc, "run_id", """
                insert into served_hints (created_at, updated_at, student_id, item_ref)
                values (?, ?, 1, 'LESSON#1#2')
                """, at, at);
    }

    private static void assertAiTableConstraints(JdbcTemplate jdbc, LocalDateTime at) {
        // Enum columns take only the exact values the application writes: another case or an unknown value is refused.
        jdbc.update("""
                insert into ai_chat_sessions (id, user_id, created_at, updated_at)
                values (1, 1, ?, ?)
                """, at, at);
        jdbc.update("""
                insert into ai_chat_messages (id, session_id, sender_role, message_text, created_at, updated_at)
                values (1, 1, 'USER', 'hello', ?, ?)
                """, at, at);
        assertRejected(jdbc, "chk_ai_chat_messages_sender_role", """
                insert into ai_chat_messages (id, session_id, sender_role, message_text, created_at, updated_at)
                values (2, 1, 'user', 'bad', ?, ?)
                """, at, at);

        jdbc.update("""
                insert into ai_usage_logs (id, user_id, user_role, feature_key, status, created_at, updated_at)
                values (1, 1, 'STUDENT', 'CHAT_TUTOR', 'SUCCESS', ?, ?)
                """, at, at);
        assertRejected(jdbc, "chk_ai_usage_logs_status", """
                insert into ai_usage_logs (id, user_id, user_role, feature_key, status, created_at, updated_at)
                values (2, 1, 'STUDENT', 'CHAT_TUTOR', 'success', ?, ?)
                """, at, at);

        jdbc.update("""
                insert into ai_response_reports
                    (id, student_user_id, feature_key, status, reason_category, ai_response_snapshot, reviewed_at, created_at, updated_at)
                values (1, 1, 'LEARNING_PLAN', 'PENDING_REVIEW', 'DOES_NOT_MATCH_INPUT', 'resp-1', null, ?, ?)
                """, at, at);
        assertThatThrownBy(() -> jdbc.update("""
                insert into ai_response_reports
                    (id, student_user_id, feature_key, status, reason_category, ai_response_snapshot, reviewed_at, created_at, updated_at)
                values (2, 1, 'CHAT_TUTOR', 'pending_review', 'OTHER', 'resp', null, ?, ?)
                """, at, at))
                .isInstanceOf(DataAccessException.class)
                .rootCause()
                .hasMessageMatching("(?s).*chk_ai_response_reports_(status|review_consistency).*");
        assertRejected(jdbc, "chk_ai_response_reports_reason_category", """
                insert into ai_response_reports
                    (id, student_user_id, feature_key, status, reason_category, ai_response_snapshot, reviewed_at, created_at, updated_at)
                values (3, 1, 'CHAT_TUTOR', 'PENDING_REVIEW', 'other', 'resp', null, ?, ?)
                """, at, at);

        jdbc.update("""
                insert into ai_practice_checks
                    (id, created_at, updated_at, student_user_id, check_type, target_text, score, headline, pronunciation)
                values (1, ?, ?, 1, 'RECORDING', '你好', 88, 'Clear pronunciation', '{"overall":88}')
                """, at, at);
        // Exercise an UPDATE of the foreign key when the other, nullable parent is absent.
        assertRejected(jdbc, "fk_ai_practice_checks_student_user",
                "update ai_practice_checks set student_user_id = 999999 where id = 1");
        assertThat(jdbc.queryForObject("select student_user_id from ai_practice_checks where id = 1", Long.class))
                .isEqualTo(1L);
        assertRejected(jdbc, "check_type", """
                insert into ai_practice_checks
                    (id, created_at, updated_at, student_user_id, check_type, target_text, score, headline)
                values (2, ?, ?, 1, 'TONES', '再见', 80, 'Rejected')
                """, at, at);
        assertRejected(jdbc, "chk_ai_practice_checks_scores", """
                insert into ai_practice_checks
                    (id, created_at, updated_at, student_user_id, check_type, target_text, score, headline)
                values (3, ?, ?, 1, 'HANDWRITING', '再见', 101, 'Rejected')
                """, at, at);
        // One row per AI feature, with a source the application knows.
        jdbc.update("""
                insert into ai_feature_configs (feature, source, provider, version, created_at, updated_at, updated_by_user_id)
                values ('CHAT_TUTOR', 'CUSTOM', 'anthropic', 0, ?, ?, 1)
                """, at, at);
        assertRejected(jdbc, "source", """
                insert into ai_feature_configs (feature, source, version, created_at, updated_at)
                values ('QUIZ_DRAFT', 'ALWAYS', 0, ?, ?)
                """, at, at);
        assertRejected(jdbc, "PRIMARY", """
                insert into ai_feature_configs (feature, source, version, created_at, updated_at)
                values ('CHAT_TUTOR', 'OFF', 0, ?, ?)
                """, at, at);
        // A recording always has its pronunciation result; a handwriting photo never.
        assertRejected(jdbc, "chk_ai_practice_checks_pronunciation", """
                insert into ai_practice_checks
                    (id, created_at, updated_at, student_user_id, check_type, target_text, score, headline)
                values (4, ?, ?, 1, 'RECORDING', '再见', 80, 'Rejected')
                """, at, at);
        assertRejected(jdbc, "chk_ai_practice_checks_pronunciation", """
                insert into ai_practice_checks
                    (id, created_at, updated_at, student_user_id, check_type, target_text, score, headline, pronunciation)
                values (5, ?, ?, 1, 'HANDWRITING', '再见', 80, 'Rejected', '{"overall":80}')
                """, at, at);
    }

    private static void assertSupportMessageConstraints(JdbcTemplate jdbc, LocalDateTime at) {
        // A staff reply records its e-mail delivery; a requester's message has none.
        jdbc.update("""
                insert into support_requests (id, request_number, requester_email, requester_role, subject,
                    request_topic, request_status, created_at, updated_at)
                values (1, 1042, 'visitor@example.com', 'VISITOR', 'Question', 'OTHER', 'ANSWERED', ?, ?)
                """, at, at);
        jdbc.update("""
                insert into support_messages (id, request_id, from_support, body, delivery_status, created_at, updated_at)
                values (1, 1, false, 'Question', null, ?, ?),
                       (2, 1, true, 'Reply', 'ACCEPTED', ?, ?)
                """, at, at, at, at);
        assertRejected(jdbc, "chk_support_messages_delivery_status", """
                insert into support_messages (id, request_id, from_support, body, created_at, updated_at)
                values (3, 1, true, 'Reply without delivery', ?, ?)
                """, at, at);
        assertRejected(jdbc, "chk_support_messages_delivery_status", """
                insert into support_messages (id, request_id, from_support, body, delivery_status, created_at, updated_at)
                values (4, 1, false, 'Question with delivery', 'ACCEPTED', ?, ?)
                """, at, at);
    }

    private static void assertRejected(JdbcTemplate jdbc, String expectedMessage, String sql, Object... args) {
        assertThatThrownBy(() -> jdbc.update(sql, args))
                .isInstanceOf(DataAccessException.class)
                .rootCause()
                .hasMessageContaining(expectedMessage);
    }

    private String supportRequestColumnType(String column) {
        return jdbcTemplate.queryForObject("""
                select column_type from information_schema.columns
                where table_schema = database() and table_name = 'support_requests' and column_name = ?
                """, String.class, column);
    }

    private Long count(String countQuery) {
        return jdbcTemplate.queryForObject(countQuery, Long.class);
    }

    private List<String> indexColumns(String table, String index) {
        return jdbcTemplate.queryForList("""
                select column_name from information_schema.statistics
                where table_schema = database() and table_name = ? and index_name = ?
                order by seq_in_index asc
                """, String.class, table, index);
    }
}
