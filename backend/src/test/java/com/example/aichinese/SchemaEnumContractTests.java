package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.enums.LevelCheckDifficulty;
import com.example.aichinese.entity.enums.AiChatSenderRole;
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
import com.example.aichinese.support.FlywayMigrationFiles;

/**
 * Pins Java enum values against the enum columns and CHECK constraints of the consolidated MySQL schema migration.
 */
class SchemaEnumContractTests {

    private static final Pattern ENUM_VALUE = Pattern.compile("'([^']+)'");
    private static final Pattern CREATE_TABLE = Pattern.compile(
            "^CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?`?(\\w+)`?",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern ADD_ENUM = Pattern.compile(
            "^ALTER\\s+TABLE\\s+(\\w+)\\s+ADD\\s+COLUMN\\s+(\\w+)\\s+ENUM\\s*\\(([^)]+)\\)\\s+NULL$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern ALTER_TABLE = Pattern.compile(
            "^ALTER\\s+TABLE\\s+(\\w+)\\s+(.+)$", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern ADD_INTEGER_COLUMN = Pattern.compile(
            "ADD\\s+COLUMN\\s+\\w+\\s+(?:BIGINT\\s+NULL|(?:TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT)"
                    + "\\s+NOT\\s+NULL\\s+DEFAULT\\s+-?\\d+)",
            Pattern.CASE_INSENSITIVE);
    private static final String SINGLE_COLUMN = "\\(\\s*\\w+\\s*\\)";
    private static final Pattern ADD_KEY_CONSTRAINT = Pattern.compile(
            "ADD\\s+CONSTRAINT\\s+\\w+\\s+(?:UNIQUE\\s*" + SINGLE_COLUMN
                    + "|FOREIGN\\s+KEY\\s*" + SINGLE_COLUMN + "\\s+REFERENCES\\s+\\w+\\s*" + SINGLE_COLUMN + ")",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern MODIFY_TEXT_COLUMN = Pattern.compile(
            "MODIFY\\s+(\\w+)\\s+VARCHAR\\(\\d+\\)\\s+CHARACTER\\s+SET\\s+\\w+\\s+COLLATE\\s+\\w+\\s+"
                    + "(?:NOT\\s+NULL|GENERATED\\s+ALWAYS\\s+AS\\s*\\([^()]*\\)\\s+STORED)",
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

    /** Table -> enum column -> its values, as the schema creates them. */
    private static final Map<String, Map<String, Set<String>>> ENUM_COLUMNS = new LinkedHashMap<>();
    /** Table -> check constraint name -> its balanced CHECK(...) body, as the schema creates them. */
    private static final Map<String, Map<String, String>> CHECK_CONSTRAINTS = new LinkedHashMap<>();

    @BeforeAll
    static void readSchema() throws IOException {
        ENUM_COLUMNS.clear();
        CHECK_CONSTRAINTS.clear();
        for (Path migration : FlywayMigrationFiles.inVersionOrder()) {
            String text = Files.readString(migration);
            // Strip whole-line SQL "--" comments before splitting semicolon-delimited statements.
            String code = text.lines()
                    .filter(line -> !line.strip().startsWith("--"))
                    .collect(Collectors.joining("\n"));
            for (String statement : code.split(";")) {
                apply(statement.strip());
            }
        }
    }

    private static void apply(String statement) {
        if (statement.isEmpty()) {
            return;
        }
        Matcher addition = ADD_ENUM.matcher(statement);
        if (addition.matches()) {
            ENUM_COLUMNS.get(addition.group(1).toLowerCase(Locale.ROOT)).put(
                    addition.group(2).toLowerCase(Locale.ROOT), extractEnumValues(addition.group(3)));
            return;
        }
        Matcher alteration = ALTER_TABLE.matcher(statement);
        if (alteration.matches()) {
            // Plain integer additions and single-column keys preserve the enum and CHECK definitions.
            Map<String, Set<String>> enumColumns = ENUM_COLUMNS.get(alteration.group(1).toLowerCase(Locale.ROOT));
            assertThat(enumColumns).as("Existing table in %s", statement).isNotNull();
            for (String clause : alteration.group(2).split(",")) {
                String change = clause.strip();
                if (ADD_INTEGER_COLUMN.matcher(change).matches() || ADD_KEY_CONSTRAINT.matcher(change).matches()) {
                    continue;
                }
                Matcher modified = MODIFY_TEXT_COLUMN.matcher(change);
                assertThat(modified.matches()).as("Unhandled schema change: %s", clause).isTrue();
                assertThat(enumColumns).as("Modified text column must not replace an enum")
                        .doesNotContainKey(modified.group(1).toLowerCase(Locale.ROOT));
            }
            return;
        }
        assertThat(UNSUPPORTED_DDL.matcher(statement).find())
                .as("Extend apply() to track this schema change: %s",
                        statement)
                .isFalse();
        Matcher table = CREATE_TABLE.matcher(statement);
        if (!table.find()) {
            return;
        }
        String name = table.group(1).toLowerCase(Locale.ROOT);
        ENUM_COLUMNS.put(name, enumColumns(statement));
        CHECK_CONSTRAINTS.put(name, checkConstraints(statement));
    }

    private static Map<String, Set<String>> enumColumns(String statement) {
        Map<String, Set<String>> columns = new LinkedHashMap<>();
        Matcher column = ENUM_COLUMN.matcher(statement);
        while (column.find()) {
            columns.put(column.group(1).toLowerCase(Locale.ROOT), extractEnumValues(column.group(2)));
        }
        return columns;
    }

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
            Map.entry("delivery_status", SupportDeliveryStatus.values()),
            Map.entry("lesson_kind", LearnLessonKind.values()),
            Map.entry("question_kind", LearnQuestionType.values()),
            Map.entry("publish_status", PublishStatus.values()),
            Map.entry("mistake_source", MistakeSource.values()),
            Map.entry("answer_kind", AnswerKind.values()),
            Map.entry("skill", LevelCheckSkill.values()),
            Map.entry("mandarin_level", LevelCheckLevel.values()),
            Map.entry("practice_type", PracticeType.values()),
            Map.entry("activity_type", ClassActivityType.values()),
            Map.entry("plan_setup_state", PlanSetupState.values()),
            Map.entry("plan_reason", PlanReason.values()),
            Map.entry("plan_pace", PlanPace.values()),
            Map.entry("self_level", PlanSelfLevel.values()),
            Map.entry("placed_level", MandarinLevel.values()),
            Map.entry("target_level", MandarinLevel.values()),
            Map.entry("step_kind", PlanStepKind.values()),
            Map.entry("confidence", AnswerConfidence.values()),
            Map.entry("hint_mode", HintMode.values()));

    private static final Map<String, Enum<?>[]> EXPECTED_ENUM_CHECKS = Map.of(
            "chk_ai_chat_messages_sender_role", AiChatSenderRole.values(),
            "chk_ai_usage_logs_status", AiRequestStatus.values(),
            "chk_ai_response_reports_status", AiResponseReportStatus.values(),
            "chk_ai_response_reports_reason_category", AiResponseReportReason.values(),
            "chk_ai_response_reports_review_consistency", AiResponseReportStatus.values(),
            "chk_quiz_questions_question_type", QuizQuestionType.values(),
            "chk_notifications_read_state", NotificationStatus.values(),
            "chk_recorded_videos_source_reference", RecordedVideoSourceType.values());

    private static Map<String, String> checkConstraints(String statement) {
        Map<String, String> checks = new LinkedHashMap<>();
        Matcher matcher = CHECK_CONSTRAINT.matcher(statement);
        while (matcher.find()) {
            String constraintName = matcher.group(1).toLowerCase(Locale.ROOT);
            int openParen = matcher.end() - 1;
            int end = findClosingParenEnd(statement, openParen);
            assertThat(end > openParen)
                    .as("CHECK constraint %s must have balanced parentheses", constraintName)
                    .isTrue();
            checks.put(constraintName, statement.substring(openParen, end));
        }
        return checks;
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

    @Test
    void addedKeysDoNotHideUnknownClausesOrEnumReplacements() {
        String prefix = "ALTER TABLE quizzes ADD CONSTRAINT example_key UNIQUE (lesson_id), ";
        assertThatThrownBy(() -> apply(prefix + "ADD CONSTRAINT example_check CHECK (id > 0)"))
                .isInstanceOf(AssertionError.class).hasMessageContaining("Unhandled schema change");
        assertThatThrownBy(() -> apply(prefix + "MODIFY content_status VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL"))
                .isInstanceOf(AssertionError.class).hasMessageContaining("Modified text column must not replace an enum");
    }

    @Test
    void databaseEnumColumnsContainEveryApplicationEnumValue() {
        EXPECTED_ENUM_COLUMNS.forEach(SchemaEnumContractTests::assertColumnEnumDefinitions);

        Set<String> allSchemaEnumColumns = ENUM_COLUMNS.values().stream()
                .flatMap(columns -> columns.keySet().stream())
                .collect(Collectors.toCollection(LinkedHashSet::new));
        assertThat(EXPECTED_ENUM_COLUMNS.keySet())
                .as("Every database ENUM column in the schema must be covered by this contract test")
                .containsExactlyInAnyOrderElementsOf(allSchemaEnumColumns);
    }

    /** Removed teacher-era tables/columns and dropped unused enum columns stay absent. */
    @Test
    void removedAndDroppedEnumColumnsAreGone() {
        assertThat(ENUM_COLUMNS).doesNotContainKeys(
                "teacher_profiles", "teacher_verification_documents", "teacher_verification_reviews", "live_classes",
                "class_questions", "teacher_feedback", "class_content_events");
        assertThat(ENUM_COLUMNS.get("course_packages")).doesNotContainKey("revision_status");
        assertThat(ENUM_COLUMNS.get("quizzes")).doesNotContainKey("learning_stage");
        assertThat(ENUM_COLUMNS.get("learning_modules")).doesNotContainKey("content_status");
        assertThat(ENUM_COLUMNS.get("ai_chat_sessions")).doesNotContainKey("feature_key");
    }

    @Test
    void domainCheckConstraintsContainEveryApplicationEnumValue() {
        EXPECTED_ENUM_CHECKS.forEach(SchemaEnumContractTests::assertCheckValues);

        Set<String> allStringLiteralChecks = CHECK_CONSTRAINTS.values().stream()
                .flatMap(checks -> checks.entrySet().stream())
                .filter(entry -> !extractEnumValues(entry.getValue()).isEmpty())
                .map(Map.Entry::getKey)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        assertThat(EXPECTED_ENUM_CHECKS.keySet())
                .as("Every CHECK constraint referencing string literals in the schema must be covered by this contract test")
                .containsExactlyInAnyOrderElementsOf(allStringLiteralChecks);
    }

    @Test
    void crossColumnIntegrityCheckConstraintsStayPresent() {
        assertThat(CHECK_CONSTRAINTS.get("admin_invites"))
                .containsKey("chk_admin_invites_not_accepted_and_cancelled");
        assertThat(CHECK_CONSTRAINTS.get("admin_invites").get("chk_admin_invites_not_accepted_and_cancelled"))
                .containsIgnoringCase("accepted_at")
                .containsIgnoringCase("cancelled_at");

        assertThat(CHECK_CONSTRAINTS.get("ai_response_reports"))
                .containsKey("chk_ai_response_reports_snapshot_source");
        assertThat(CHECK_CONSTRAINTS.get("ai_response_reports").get("chk_ai_response_reports_snapshot_source"))
                .containsIgnoringCase("ai_response_snapshot");
    }

    private static Set<String> extractEnumValues(String rawEnumBody) {
        return ENUM_VALUE.matcher(rawEnumBody).results()
                .map(match -> match.group(1))
                .collect(Collectors.toCollection(LinkedHashSet::new));
    }

    /** Every enum column with this name, in whichever tables have one, must list exactly the application values. */
    private static void assertColumnEnumDefinitions(String columnName, Enum<?>[] applicationEnumValues) {
        List<String> expected = enumNames(applicationEnumValues);
        assertThat(ENUM_COLUMNS.entrySet())
                .filteredOn(table -> table.getValue().containsKey(columnName))
                .as("Tables with an enum column named %s", columnName)
                .isNotEmpty()
                .allSatisfy(table -> assertThat(table.getValue().get(columnName))
                        .as("Database enum values for %s.%s", table.getKey(), columnName)
                        .containsExactlyInAnyOrderElementsOf(expected));
    }

    /** Asserts that the CHECK constraint defined in the schema lists exactly the expected enum values. */
    private static void assertCheckValues(String constraintName, Enum<?>[] expectedValues) {
        String key = constraintName.toLowerCase(Locale.ROOT);
        List<String> definitions = CHECK_CONSTRAINTS.values().stream()
                .map(tableChecks -> tableChecks.get(key))
                .filter(Objects::nonNull)
                .toList();
        assertThat(definitions).as("The schema must have the check constraint " + constraintName).hasSize(1);
        assertThat(extractEnumValues(definitions.getFirst()))
                .as("Database check values for " + constraintName)
                .containsExactlyInAnyOrderElementsOf(enumNames(expectedValues));
    }

    private static List<String> enumNames(Enum<?>[] values) {
        return Arrays.stream(values).map(Enum::name).toList();
    }
}
