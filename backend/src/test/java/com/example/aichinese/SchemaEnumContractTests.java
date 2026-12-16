package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.enums.LevelCheckDifficulty;
import com.example.aichinese.entity.enums.AiChatSenderRole;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.entity.enums.AiResponseReportReason;
import com.example.aichinese.entity.enums.AiResponseReportStatus;
import com.example.aichinese.entity.enums.AnswerConfidence;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.ClassActivityType;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.HintMode;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.LearnQuestionType;
import com.example.aichinese.entity.enums.LearningStage;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.MistakeSource;
import com.example.aichinese.entity.enums.NotificationStatus;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.PlanPace;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.PlanSelfLevel;
import com.example.aichinese.entity.enums.PlanSetupState;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.entity.enums.PracticeCheckType;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.entity.enums.RecordedVideoSourceType;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.entity.enums.SupportClosedBy;
import com.example.aichinese.entity.enums.SupportDeliveryStatus;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.entity.enums.SupportRequesterRole;
import com.example.aichinese.entity.enums.SupportTopic;

/**
 * Pins Java enum values against the enum columns and CHECK constraints of the Flyway schema.
 */
class SchemaEnumContractTests {

    private static final Pattern ENUM_VALUE = Pattern.compile("'([^']+)'");
    private static final Pattern CREATE_TABLE = Pattern.compile(
            "^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?`?(\\w+)`?",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern UNSUPPORTED_DDL = Pattern.compile(
            "^(?:ALTER|DROP)\\s+TABLE\\b",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern ENUM_COLUMN = Pattern.compile(
            "`?(\\w+)`?\\s+enum\\s*\\(([^)]*)\\)",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern CHECK_CONSTRAINT = Pattern.compile(
            "CONSTRAINT\\s+`?(\\w+)`?\\s+CHECK\\s*\\(",
            Pattern.CASE_INSENSITIVE);

    private static final MandarinLevel[] V1_MANDARIN_LEVELS = {
            MandarinLevel.BEGINNER_1, MandarinLevel.BEGINNER_2, MandarinLevel.NEW_TO_MANDARIN };

    private static final Map<String, Enum<?>[]> EXPECTED_ENUM_COLUMNS = Map.ofEntries(
            Map.entry("content_status", ContentStatus.values()),
            Map.entry("status_before_archive", ContentStatus.values()),
            Map.entry("difficulty", LevelCheckDifficulty.values()),
            Map.entry("notification_status", NotificationStatus.values()),
            Map.entry("notification_type", NotificationType.values()),
            Map.entry("source_type", RecordedVideoSourceType.values()),
            Map.entry("name", RoleName.values()),
            Map.entry("learning_stage", LearningStage.values()),
            Map.entry("check_type", PracticeCheckType.values()),
            Map.entry("feature_key", AiFeatureKey.values()),
            Map.entry("request_status", SupportRequestStatus.values()),
            Map.entry("request_topic", SupportTopic.values()),
            Map.entry("requester_role", SupportRequesterRole.values()),
            Map.entry("closed_by", SupportClosedBy.values()),
            Map.entry("delivery_status", new SupportDeliveryStatus[] {
                    SupportDeliveryStatus.PENDING, SupportDeliveryStatus.ACCEPTED, SupportDeliveryStatus.UNCONFIRMED }),
            Map.entry("lesson_kind", LearnLessonKind.values()),
            Map.entry("question_kind", LearnQuestionType.values()),
            Map.entry("publish_status", PublishStatus.values()),
            Map.entry("mistake_source", MistakeSource.values()),
            Map.entry("answer_kind", AnswerKind.values()),
            Map.entry("skill", LevelCheckSkill.values()),
            Map.entry("mandarin_level", new LevelCheckLevel[] {
                    LevelCheckLevel.BEGINNER_1, LevelCheckLevel.BEGINNER_2 }),
            Map.entry("practice_type", PracticeType.values()),
            Map.entry("activity_type", ClassActivityType.values()),
            Map.entry("plan_setup_state", PlanSetupState.values()),
            Map.entry("plan_reason", PlanReason.values()),
            Map.entry("plan_pace", PlanPace.values()),
            Map.entry("self_level", new PlanSelfLevel[] {
                    PlanSelfLevel.A_LITTLE, PlanSelfLevel.NEW_TO_MANDARIN, PlanSelfLevel.NOT_SURE, PlanSelfLevel.THE_BASICS }),
            Map.entry("placed_level", V1_MANDARIN_LEVELS),
            Map.entry("target_level", V1_MANDARIN_LEVELS),
            Map.entry("step_kind", PlanStepKind.values()),
            Map.entry("confidence", AnswerConfidence.values()),
            Map.entry("hint_mode", HintMode.values()),
            Map.entry("feature", AiFeature.values()),
            Map.entry("source", AiFeatureSource.values()));

    private static final Map<String, Enum<?>[]> EXPECTED_ENUM_CHECKS = Map.of(
            "chk_ai_chat_messages_sender_role", AiChatSenderRole.values(),
            "chk_ai_usage_logs_status", AiRequestStatus.values(),
            "chk_ai_response_reports_status", AiResponseReportStatus.values(),
            "chk_ai_response_reports_reason_category", AiResponseReportReason.values(),
            "chk_ai_response_reports_review_consistency", AiResponseReportStatus.values(),
            "chk_quiz_questions_question_type", QuizQuestionType.values(),
            "chk_notifications_read_state", NotificationStatus.values(),
            "chk_recorded_videos_source_reference", RecordedVideoSourceType.values());

    /** Cross-column state rules that name some values of an enum: every value they name must be one of the enum's. */
    private static final Map<String, Enum<?>[]> EXPECTED_STATE_CHECKS = Map.of(
            "chk_ai_practice_checks_pronunciation", PracticeCheckType.values(),
            "chk_course_packages_archived_at", ContentStatus.values(),
            "chk_lessons_status_before_archive", ContentStatus.values());

    private final Set<String> columns = new LinkedHashSet<>();
    private final Set<String> checks = new LinkedHashSet<>();
    private final Set<String> literalChecks = new LinkedHashSet<>();
    private final Set<String> practiceChecks = new LinkedHashSet<>();

    @Test
    void schemaMatchesApplicationEnumsAndIntegrityChecks() throws IOException {
        String code = Files.readString(Path.of("src/main/resources/db/migration/V1__schema.sql")).lines()
                .filter(line -> !line.strip().startsWith("--"))
                .collect(Collectors.joining("\n"));
        for (String statement : code.split(";")) {
            verifyTable(statement.strip());
        }
        assertThat(columns).containsExactlyInAnyOrderElementsOf(EXPECTED_ENUM_COLUMNS.keySet());
        Set<String> expected = new LinkedHashSet<>(EXPECTED_ENUM_CHECKS.keySet());
        expected.addAll(EXPECTED_STATE_CHECKS.keySet());
        assertThat(literalChecks).containsExactlyInAnyOrderElementsOf(expected);
        assertThat(checks).contains("chk_admin_invites_not_accepted_and_cancelled", "chk_ai_response_reports_snapshot_source");
        assertThat(practiceChecks).containsExactlyInAnyOrder(
                "chk_ai_practice_checks_scores", "chk_ai_practice_checks_pronunciation");
    }

    @Test
    void upgradedDeliveryColumnMatchesApplicationAndPreservesExistingOrdinals() throws IOException {
        String sql = Files.readString(Path.of("src/main/resources/db/migration/V2__support_in_app.sql"));
        assertThat(extractEnumValues(sql)).containsExactlyElementsOf(
                Arrays.stream(SupportDeliveryStatus.values()).map(Enum::name).toList());
    }

    @Test
    void upgradedPlanLevelsMatchApplicationAndPreserveExistingOrdinals() throws IOException {
        String sql = Files.readString(Path.of("src/main/resources/db/migration/V8__plan_self_placement.sql"));
        assertThat(sql).containsIgnoringCase("ALTER TABLE learning_plans");
        Map<String, Enum<?>[]> levels = Map.of(
                "self_level", PlanSelfLevel.values(),
                "placed_level", MandarinLevel.values(),
                "target_level", MandarinLevel.values());
        Matcher column = ENUM_COLUMN.matcher(sql);
        while (column.find()) {
            String name = column.group(1).toLowerCase(Locale.ROOT);
            Set<String> values = extractEnumValues(column.group(2));
            assertValues(name, values, levels.get(name));
            assertThat(values).as(name).startsWith(
                    Arrays.stream(EXPECTED_ENUM_COLUMNS.get(name)).map(Enum::name).toArray(String[]::new));
            columns.add(name);
        }
        assertThat(columns).containsExactlyInAnyOrderElementsOf(levels.keySet());
    }

    @Test
    void upgradedQuestionBandsMatchApplicationAndPreserveExistingOrdinals() throws IOException {
        String sql = Files.readString(Path.of("src/main/resources/db/migration/V9__extend_level_check.sql"));
        assertThat(sql).containsIgnoringCase("ALTER TABLE level_check_questions").contains("mandarin_level");
        assertThat(extractEnumValues(sql)).containsExactlyElementsOf(
                Arrays.stream(LevelCheckLevel.values()).map(Enum::name).toList());
    }

    private void verifyTable(String statement) {
        assertThat(UNSUPPORTED_DDL.matcher(statement).find())
                .as("Define each table in its CREATE statement: %s", statement)
                .isFalse();
        Matcher create = CREATE_TABLE.matcher(statement);
        if (!create.find()) return;
        String table = create.group(1).toLowerCase(Locale.ROOT);

        Matcher column = ENUM_COLUMN.matcher(statement);
        while (column.find()) {
            String name = column.group(1).toLowerCase(Locale.ROOT);
            columns.add(name);
            assertValues(table + "." + name, extractEnumValues(column.group(2)), EXPECTED_ENUM_COLUMNS.get(name));
        }
        Matcher check = CHECK_CONSTRAINT.matcher(statement);
        while (check.find()) {
            int start = check.end() - 1;
            int end = findClosingParenEnd(statement, start);
            assertThat(end).as("Balanced CHECK parentheses for %s", check.group(1)).isGreaterThan(start);
            verifyCheck(table, check.group(1).toLowerCase(Locale.ROOT), statement.substring(start, end));
        }
    }

    private void verifyCheck(String table, String name, String body) {
        assertThat(checks.add(name)).as("Unique constraint name %s", name).isTrue();
        if (table.equals("ai_practice_checks")) practiceChecks.add(name);
        switch (name) {
            case "chk_admin_invites_not_accepted_and_cancelled" -> {
                assertThat(table).isEqualTo("admin_invites");
                assertThat(body).containsIgnoringCase("accepted_at").containsIgnoringCase("cancelled_at");
            }
            case "chk_ai_response_reports_snapshot_source" -> {
                assertThat(table).isEqualTo("ai_response_reports");
                assertThat(body).containsIgnoringCase("ai_response_snapshot");
            }
            case "chk_ai_practice_checks_scores" ->
                    assertThat(body).isEqualToIgnoringCase("((`score` between 0 and 100))");
        }
        Set<String> values = extractEnumValues(body);
        if (values.isEmpty()) return;
        literalChecks.add(name);
        if (EXPECTED_STATE_CHECKS.containsKey(name)) {
            assertThat(values).as(name).isSubsetOf(Arrays.stream(EXPECTED_STATE_CHECKS.get(name)).map(Enum::name).toList());
        } else {
            assertValues(name, values, EXPECTED_ENUM_CHECKS.get(name));
        }
    }

    private static void assertValues(String label, Set<String> actual, Enum<?>[] expected) {
        assertThat(expected).as("Missing enum mapping for %s", label).isNotNull();
        assertThat(actual).as(label).containsExactlyInAnyOrderElementsOf(Arrays.stream(expected).map(Enum::name).toList());
    }

    private static int findClosingParenEnd(String sql, int openParen) {
        int depth = 0;
        boolean inSingleQuote = false;
        for (int i = openParen; i < sql.length(); i++) {
            char c = sql.charAt(i);
            if (inSingleQuote) {
                if (c == '\'' && i + 1 < sql.length() && sql.charAt(i + 1) == '\'') {
                    i++;
                } else if (c == '\'') {
                    inSingleQuote = false;
                }
                continue;
            }
            if (c == '\'') {
                inSingleQuote = true;
            } else if (c == '(') {
                depth++;
            } else if (c == ')' && --depth == 0) {
                return i + 1;
            }
        }
        return openParen;
    }

    private static Set<String> extractEnumValues(String rawEnumBody) {
        return ENUM_VALUE.matcher(rawEnumBody).results()
                .map(match -> match.group(1))
                .collect(Collectors.toCollection(LinkedHashSet::new));
    }
}
