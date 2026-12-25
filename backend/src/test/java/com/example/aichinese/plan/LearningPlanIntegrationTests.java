package com.example.aichinese.plan;

import static com.example.aichinese.support.LearningApiTestClient.PLAN;
import static com.example.aichinese.support.LearningApiTestClient.SKIPPED_CHECK;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static java.util.Collections.singletonMap;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.MvcResult;

import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnLessonCompletion;
import com.example.aichinese.entity.LearningPlan;
import com.example.aichinese.entity.LearningPlanStep;
import com.example.aichinese.entity.PointsTransaction;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.repository.LearningPlanStepRepository;
import com.example.aichinese.repository.PointsTransactionRepository;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.service.learn.XpService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.fasterxml.jackson.databind.JsonNode;

import jakarta.persistence.EntityManager;

/**
 * The learning plan end to end: setup state, building from the level check (verified by the server), the
 * rule-based plan when SparkBot is unavailable (the test profile has no AI provider), new goals and retaken checks
 * as new versions, Home, and who may read what.
 */
class LearningPlanIntegrationTests extends ApiIntegrationTest {

    private static final String HOME = "/api/v1/students/home";

    @Autowired
    private LearningPlanRepository planRepository;

    @Autowired
    private LearningPlanStepRepository stepRepository;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private LearnLessonCompletionRepository completionRepository;

    @Autowired
    private LearnClock clock;

    @Autowired
    private PointsTransactionRepository pointsTransactionRepository;

    @Test
    void deferringSetupWithoutADisplayedDraftKeepsAnotherTabsDraft() throws Exception {
        String token = api.registerStudent(uniqueEmail("defer-setup"));
        JsonNode draft = buildDraft(token, goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of()));
        long id = draft.path("id").asLong();
        mockMvc.perform(api.authPost(PLAN + "/skip", token).param("discardDraft", "false"))
                .andExpect(status().isOk());
        mockMvc.perform(api.authGet(HOME, token)).andExpect(jsonPath("$.data.setupState").value("SKIPPED"));
        mockMvc.perform(api.authGet(PLAN + "?includeDraft=true", token)).andExpect(jsonPath("$.data.id").value(id));
        mockMvc.perform(api.authPost(PLAN + "/confirm", token).param("basePlanId", Long.toString(id)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(id));
    }

    @ParameterizedTest
    @ValueSource(strings = {"confirm", "skip", "class-pick"})
    void setupActionsStayWithTheDraftShownToTheLearner(String action) throws Exception {
        String token = api.registerStudent(uniqueEmail("stale-plan-action"));
        JsonNode first = buildDraft(token, goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of()));
        long firstId = first.path("id").asLong();
        JsonNode replacement = api.data(mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of(
                        "goal", goal("WORK", List.of("GREET_CUSTOMERS"), "UNDER_30_MIN", List.of()), "basePlanId", firstId)))
                .andExpect(status().isOk()).andReturn());
        long currentId = replacement.path("id").asLong();
        assertThat(currentId).isPositive().isNotEqualTo(firstId);
        var request = action.equals("class-pick")
                ? api.jsonPut(PLAN + "/class-pick", token, singletonMap("classId", null))
                : api.authPost(PLAN + "/" + action, token);
        mockMvc.perform(request.param("basePlanId", Long.toString(firstId)))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(PLAN + "?includeDraft=true", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(currentId));
        mockMvc.perform(api.authGet(PLAN, token)).andExpect(status().isOk()).andExpect(jsonPath("$.data").doesNotExist());
    }

    @Test
    void aNewStudentStartsWithTheSetupAndMaySetItUpLater() throws Exception {
        String email = uniqueEmail("plan-new");
        String token = api.registerStudent(email);
        mockMvc.perform(api.authPost("/api/v1/users/me/email-confirmation", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.deliveryAvailable").value(false));
        assertThat(jdbc.queryForObject("select count(*) from email_confirmation_tokens where user_id = ?",
                Long.class, user(email).getId())).isZero();
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.setupState").value("NOT_STARTED"))
                .andExpect(jsonPath("$.data.firstTime").value(true))
                .andExpect(jsonPath("$.data.email.confirmed").value(false))
                .andExpect(jsonPath("$.data.email.deliveryAvailable").value(false))
                .andExpect(jsonPath("$.data.next.unitNumber").value(1))
                .andExpect(jsonPath("$.data.next.character").isString())
                .andExpect(jsonPath("$.data.plan").doesNotExist());

        mockMvc.perform(api.authPost(PLAN + "/skip", token))
                .andExpect(status().isOk());
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.setupState").value("SKIPPED"));
        mockMvc.perform(api.authGet(PLAN, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").doesNotExist());
        mockMvc.perform(api.authGet(PLAN + "/overview", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.plan").doesNotExist());
    }

    @Test
    void aBrandNewStudentSkipsTheCheckAndGetsARuleBasedPlanFromUnitOne() throws Exception {
        String email = uniqueEmail("plan-brand-new");
        String token = api.registerStudent(email);
        JsonNode plan = api.startPlan(token, goal("TRAVEL", List.of("ORDER_FOOD", "ASK_DIRECTIONS"), "HOURS_2_PLUS",
                List.of("LISTENING")), SKIPPED_CHECK);

        assertThat(plan.required("aiAssisted").asBoolean(true)).isFalse();
        assertThat(plan.path("goal").path("title").isNull()).isTrue();
        assertThat(plan.path("level").path("placed").asText()).isEqualTo("NEW_TO_MANDARIN");
        Long studentId = studentProfile(email).getId();
        assertThat(plansOf(studentId))
                .singleElement()
                .satisfies(saved -> assertThat(saved.getLevelCheckedAt()).isNull());
        JsonNode first = plan.path("steps").get(0);
        assertThat(first.path("kind").asText()).isEqualTo("LEARN_UNIT");
        assertThat(first.path("unitNumber").asInt()).isEqualTo(1);
        assertThat(first.path("status").asText()).isEqualTo("NEXT");
        assertThat(first.required("quickReview").asBoolean(true)).isFalse();
        // Ordering food matches Unit 3 ("Want") and asking the way matches Unit 4 ("Question words").
        List<Integer> units = learnUnitNumbers(plan);
        assertThat(units).startsWith(1, 2, 3, 4);
        assertThat(units).isSorted();
        assertThat(plan.path("weeks").path("current").asInt()).isEqualTo(1);
        assertThat(plan.path("progress").path("status").asText()).isEqualTo("STARTS_TODAY");
        assertThat(plan.path("thisWeek").findValuesAsText("kind")).contains("LEARN_NEXT", "XIAOMEI");

        // The daily time leaves the daily goal (an Account setting) at a new learner's 20 XP; the setup is done;
        // SparkBot's unavailability was logged under Learning plans.
        assertThat(plan.path("pace").path("key").asText()).isEqualTo("HOURS_2_PLUS");
        assertThat(plan.path("pace").path("minMinutesPerDay").asInt()).isEqualTo(120);
        assertThat(plan.path("pace").path("maxMinutesPerDay").isNull()).isTrue();
        mockMvc.perform(api.authGet("/api/v1/students/daily-goal", token))
                .andExpect(jsonPath("$.data.dailyGoalXp").value(20));
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.setupState").value("COMPLETED"))
                .andExpect(jsonPath("$.data.plan.week").value(1));
        Long userId = user(email).getId();
        assertThat(jdbc.queryForObject("select count(*) from ai_usage_logs where user_id = ? and feature_key = ?",
                Long.class, userId, AiFeatureKey.LEARNING_PLAN.name())).isOne();
    }

    @Test
    void aQuestionEditAfterTheResultCannotChangeTheConfirmedPlacement() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-confirmed-level"));
        FinishedCheck check = finishCheck(token, "BEGINNER_1");
        Object lastId = check.answers().getLast().get("questionId");
        String update = "update level_check_questions set mandarin_level = ? where id = ?";
        assertThat(jdbc.queryForObject("select mandarin_level from level_check_questions where id = ?",
                String.class, lastId)).isEqualTo("INTERMEDIATE");
        jdbc.update(update, "BEGINNER_1", lastId);
        try {
            JsonNode plan = api.startPlan(token, goal("WORK", List.of(), "HOURS_1_TO_2", List.of()),
                    Map.of("selfLevel", "NOT_SURE", "skipped", false, "answers", check.answers(),
                            "runToken", check.runToken()));
            assertThat(plan.path("level").path("placed").asText()).isEqualTo("INTERMEDIATE");
            assertThat(learnPath(token).path("nextLesson").path("unitNumber").asInt()).isEqualTo(11);
        } finally {
            jdbc.update(update, "INTERMEDIATE", lastId);
        }
    }

    @Test
    void reviewUnitsAloneDoNotMeanTheMainPathWasCompleted() throws Exception {
        String token = api.registerStudent(uniqueEmail("review-only"));
        api.startPlan(token, goal("WORK", List.of(), "HOURS_1_TO_2", List.of()),
                Map.of("selfLevel", "INTERMEDIATE", "skipped", true, "answers", List.of()));
        List<Long> ids = jdbc.queryForList(
                "select id from learn_units where path_level = 4 and publish_status = 'PUBLISHED'", Long.class);
        assertThat(ids).isNotEmpty();
        String update = "update learn_units set publish_status = ? where id = ?";
        try {
            ids.forEach(id -> jdbc.update(update, "DRAFT", id));
            assertThat(plan(token).path("progress").path("status").asText()).isEqualTo("NO_LESSONS");
            assertThat(learnPath(token).path("levels").valueStream()).isNotEmpty()
                    .allMatch(level -> level.path("optionalReview").asBoolean());
            assertThat(home(token).required("hasPublishedLessons").asBoolean()).isFalse();
            // Nothing is finished either: the learner can still change what the plan is for.
            JsonNode edited = updateGoal(token, goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of()), 200);
            assertThat(edited.path("goal").path("reason").asText()).isEqualTo("TRAVEL");
        } finally {
            ids.forEach(id -> jdbc.update(update, "PUBLISHED", id));
        }
        assertThat(home(token).required("hasPublishedLessons").asBoolean()).isTrue();
        assertThat(learnPath(token).path("nextLesson").path("unitNumber").asInt()).isEqualTo(11);
        // The plan was rebuilt while nothing was published, so it says that there are lessons for it now.
        assertThat(plan(token).path("progress").path("status").asText()).isEqualTo("NO_LESSONS");
        assertThat(plan(token).path("progress").path("lessonsAdded").asBoolean()).isTrue();
        JsonNode rebuilt = updateGoal(token, goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of()), 200);
        assertThat(learnUnitNumbers(rebuilt)).containsExactly(11, 12);
        assertThat(rebuilt.path("progress").path("lessonsAdded").asBoolean(true)).isFalse();
    }

    @Test
    void theServerGradesACompletedCheckAndStartsAtTheAssessedBand() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-strong"));
        FinishedCheck check = finishCheck(token, "BEGINNER_1");
        JsonNode plan = api.startPlan(token, goal("WORK", List.of("GREET_CUSTOMERS"), "HOURS_1_TO_2", List.of()),
                Map.of("selfLevel", "NOT_SURE", "skipped", false, "answers", check.answers(),
                        "runToken", check.runToken()));
        assertThat(plan.path("level").path("placed").asText()).isEqualTo("INTERMEDIATE");
        assertThat(learnUnitNumbers(plan)).containsExactly(11, 12);
        assertThat(learnPath(token).path("nextLesson").path("unitNumber").asInt()).isEqualTo(11);
    }

    @ParameterizedTest
    @CsvSource({
            "NEW_TO_MANDARIN, NEW_TO_MANDARIN, HSK1",
            "A_LITTLE, BEGINNER_1, HSK1",
            "THE_BASICS, BEGINNER_2, HSK2",
            "ELEMENTARY, ELEMENTARY, HSK3",
            "INTERMEDIATE, INTERMEDIATE, HSK3"
    })
    void explicitLevelsPersistWithoutInventingCheckEvidence(String choice, String level, String tier) throws Exception {
        String email = uniqueEmail("self-level");
        String token = api.registerStudent(email);
        JsonNode built = api.startPlan(token, goal("TRAVEL", List.of("ORDER_FOOD"), "UNDER_30_MIN", List.of()),
                Map.of("selfLevel", choice, "skipped", true, "answers", List.of()));
        assertThat(plan(token).path("level").path("placed").asText()).isEqualTo(level);
        assertThat(built.path("level").required("selfSelected").asBoolean()).isTrue();
        assertThat(overview(token).path("plan").path("level").asText()).isEqualTo(level);
        assertThat(plansOf(studentProfile(email).getId())).singleElement().satisfies(saved -> {
            assertThat(saved.getSelfLevel().name()).isEqualTo(choice);
            assertThat(saved.getLevelCheckedAt()).isNull();
            assertThat(saved.getLevelCheckAnswered()).isZero();
        });
        assertThat(built.path("level").required("knownSkills").size()).isZero();
        assertThat(built.path("level").required("newSkills").size()).isZero();
        mockMvc.perform(api.authGet("/api/v1/students/hint-settings", token))
                .andExpect(jsonPath("$.data.tier").value(tier));
        int first = switch (level) {
            case "INTERMEDIATE" -> 11;
            case "ELEMENTARY" -> 9;
            case "BEGINNER_2" -> 5;
            default -> 1;
        };
        JsonNode path = learnPath(token);
        assertThat(path.path("completedLessons").asInt()).isZero();
        assertThat(path.path("nextLesson").path("unitNumber").asInt()).isEqualTo(first);
        assertThat(learnUnitNumbers(built)).startsWith(first);
        assertThat(learnUnitNumbers(plan(token))).startsWith(first);
        if (tier.equals("HSK3")) {
            assertThat(path.path("levels").get(0).path("optionalReview").asBoolean()).isTrue();
            assertThat(learnSteps(built).toList()).isNotEmpty().noneMatch(step -> step.required("quickReview").asBoolean());
        }
    }

    @Test
    void aRetakeKeepsTheMarksShownBeforeTheAnswerKeyChanged() throws Exception {
        String token = api.registerStudent(uniqueEmail("retake-key"));
        api.startPlan(token, goal("STUDY", List.of(), "UNDER_30_MIN", List.of()),
                Map.of("selfLevel", "A_LITTLE", "skipped", true));
        FinishedCheck check = finishCheck(token, "BEGINNER_1");
        long id = ((Number) check.answers().getLast().get("questionId")).longValue();
        long right = rightLevelCheckOption(id);
        long alternative = levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(id).stream()
                .filter(option -> !option.isCorrect()).findFirst().orElseThrow().getId();
        String changeKey = "update level_check_options set correct = (id = ?) where question_id = ?";
        jdbc.update(changeKey, alternative, id);
        try {
            JsonNode saved = retake(token, check);
            assertThat(saved.required("changed").asBoolean()).isTrue();
            assertThat(saved.required("level").asText()).isEqualTo("INTERMEDIATE");
            var level = plan(token).required("level");
            assertThat(level.required("knownSkills").size()).isEqualTo(8);
            assertThat(level.required("newSkills").size()).isZero();
            assertThat(learnPath(token).path("nextLesson").path("unitNumber").asInt()).isEqualTo(11);
        } finally {
            jdbc.update(changeKey, right, id);
        }
    }

    @Test
    void aHigherSelfPlacementCanConfirmItsLevelWithASignedRetake() throws Exception {
        String token = api.registerStudent(uniqueEmail("foundation-retake"));
        api.startPlan(token, goal("STUDY", List.of(), "UNDER_30_MIN", List.of()),
                Map.of("selfLevel", "INTERMEDIATE", "skipped", true));
        FinishedCheck check = finishCheck(token, "INTERMEDIATE");
        assertThat(plan(token).path("level").path("placed").asText()).isEqualTo("INTERMEDIATE");
        assertThat(retake(token, check).path("level").asText()).isEqualTo("INTERMEDIATE");
        assertThat(plan(token).path("level").path("placed").asText()).isEqualTo("INTERMEDIATE");
        assertThat(plan(token).path("level").required("selfSelected").asBoolean(true)).isFalse();
    }

    @Test
    void aSelfPlacementCannotIncludeAnAssessmentTranscript() throws Exception {
        String token = api.registerStudent(uniqueEmail("mixed-level"));
        for (var invalid : List.of(
                Map.of("selfLevel", "THE_BASICS", "skipped", true, "runToken", "unexpected"),
                Map.of("selfLevel", "ELEMENTARY", "skipped", true, "answers", List.of(Map.of("questionId", 1))))) {
            mockMvc.perform(api.jsonPost(PLAN, token, Map.of(
                            "goal", goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of()), "levelCheck", invalid)))
                    .andExpect(status().isBadRequest());
        }
    }

    @Test
    void anUnfinishedCheckOrSkippingWithNotSureIsRejected() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-unfinished"));
        mockMvc.perform(api.jsonPost(PLAN, token, Map.of(
                        "goal", goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of()),
                        "levelCheck", Map.of("selfLevel", "NOT_SURE", "skipped", true))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Finish the level check first."));

        JsonNode first = api.levelCheckNext(token, "BEGINNER_1", List.of(), null);
        long questionId = first.path("next").path("id").asLong();
        var answers = List.of(levelCheckAnswer(questionId, rightLevelCheckOption(questionId)));
        JsonNode afterOne = api.levelCheckNext(token, "BEGINNER_1", answers, first.required("runToken").asText());
        mockMvc.perform(api.jsonPost(PLAN, token, Map.of(
                        "goal", goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of()),
                        "levelCheck", Map.of("selfLevel", "NOT_SURE", "skipped", false,
                                "answers", answers,
                                "runToken", afterOne.path("runToken").asText()))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Finish the level check first."));
    }

    @Test
    void anEmptyCheckIsRefusedWhileQuestionsArePublished() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-empty-check"));
        mockMvc.perform(api.jsonPost(PLAN, token, Map.of(
                        "goal", goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of()),
                        "levelCheck", Map.of("selfLevel", "NOT_SURE", "skipped", false, "answers", List.of()))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Finish the level check first."));

        api.startTravelPlan(token);
        mockMvc.perform(api.jsonPost(PLAN + "/level-check", token, Map.of("answers", List.of())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Finish the level check first."));
    }

    @Test
    void anEmptyBankRequiresManualPlacementAndANoopRetakePreservesThePlan() throws Exception {
        String email = uniqueEmail("plan-no-questions");
        String token = api.registerStudent(email);
        try (var ignored = hidePublishedQuestions(null)) {
            // No questions cannot establish a level. The learner can choose one instead.
            JsonNode step = api.levelCheckNext(token, "BEGINNER_2", List.of(), null);
            assertThat(step.path("done").asBoolean()).isTrue();
            assertThat(step.hasNonNull("result")).isFalse();
            assertThat(step.hasNonNull("runToken")).isFalse();
            assertThat(step.path("answeredCount").asInt()).isZero();

            mockMvc.perform(api.jsonPost(PLAN, token, Map.of(
                            "goal", goal("WORK", List.of(), "HOURS_1_TO_2", List.of()),
                            "levelCheck", Map.of("selfLevel", "NOT_SURE", "skipped", false, "answers", List.of()))))
                    .andExpect(status().isBadRequest());
            JsonNode plan = api.startPlan(token, goal("WORK", List.of("GREET_CUSTOMERS"), "HOURS_1_TO_2", List.of()),
                    Map.of("selfLevel", "THE_BASICS", "skipped", true, "answers", List.of()));
            assertThat(plan.path("level").path("placed").asText()).isEqualTo("BEGINNER_2");

            // A retake starts at the plan's level; with nothing asked, the plan and its check stay as they are.
            LearningPlan before = activePlan(email);
            JsonNode retake = retake(token, Map.of("answers", List.of()));
            assertThat(retake.path("level").asText()).isEqualTo("BEGINNER_2");
            assertThat(retake.required("changed").asBoolean(true)).isFalse();
            LearningPlan after = activePlan(email);
            assertThat(after.getId()).isEqualTo(before.getId());
            assertThat(after.getLevelCheckedAt()).isEqualTo(before.getLevelCheckedAt());
        }
    }

    /** A retake with nothing to ask leaves the plan as it stands: its level and the skills of its last check. */
    @Test
    void aRetakeWithNoPublishedQuestionKeepsThePlansOwnSkills() throws Exception {
        String email = uniqueEmail("plan-retake-skills");
        String token = api.registerStudent(email);
        // A real check first: "don't know" and right answers in turn, so the plan has known and new skills.
        FinishedCheck check = finishCheck(token, "BEGINNER_1", true);
        JsonNode built = api.startPlan(token, goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of()),
                Map.of("selfLevel", "NOT_SURE", "skipped", false, "answers", check.answers(),
                        "runToken", check.runToken()));
        JsonNode level = built.path("level");
        assertThat(level.path("knownSkills").size()).isPositive();
        assertThat(level.path("newSkills").size()).isPositive();

        try (var ignored = hidePublishedQuestions(null)) {
            JsonNode retake = retake(token, Map.of("answers", List.of()));
            assertThat(retake.path("level").asText()).isEqualTo(level.path("placed").asText());
            assertThat(retake.required("changed").asBoolean(true)).isFalse();
            JsonNode kept = plan(token).path("level");
            assertThat(kept.path("knownSkills")).isEqualTo(level.path("knownSkills"));
            assertThat(kept.path("newSkills")).isEqualTo(level.path("newSkills"));
        }
    }

    @Test
    void theGoalIsValidated() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-invalid"));

        Map<String, Object> past = goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of());
        past.put("deadline", clock.today().minusDays(1).toString());
        mockMvc.perform(api.jsonPost(PLAN, token, Map.of("goal", past, "levelCheck", SKIPPED_CHECK)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Pick a date in the future, within 2 years."));

        mockMvc.perform(api.jsonPost(PLAN, token, Map.of(
                        "goal", goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of("LISTENING", "SPEAKING", "READING")),
                        "levelCheck", SKIPPED_CHECK)))
                .andExpect(status().isBadRequest());

        Map<String, Object> blankOtherReason = goal("OTHER", List.of(), "UNDER_30_MIN", List.of());
        blankOtherReason.put("reasonText", " ");
        mockMvc.perform(api.jsonPost(PLAN, token, Map.of("goal", blankOtherReason,
                        "levelCheck", SKIPPED_CHECK)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Tell us your reason in your own words."));

        Map<String, Object> longWords = goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of());
        longWords.put("goalText", "x".repeat(201));
        mockMvc.perform(api.jsonPost(PLAN, token, Map.of("goal", longWords, "levelCheck", SKIPPED_CHECK)))
                .andExpect(status().isBadRequest());
    }

    /** "Something else" names no goal, so a plan built from rules is called what the learner wrote. */
    @Test
    void aReasonOfTheLearnersOwnNamesThePlan() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-own-reason"));
        Map<String, Object> own = goal("OTHER", List.of(), "UNDER_30_MIN", List.of());
        own.put("reasonText", "My partner's family speaks Mandarin");
        JsonNode plan = api.startPlan(token, own, SKIPPED_CHECK);
        assertThat(plan.path("goal").path("title").asText()).isEqualTo("My partner's family speaks Mandarin");
        mockMvc.perform(api.authGet("/api/v1/students/home", token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.plan.goalTitle").value("My partner's family speaks Mandarin"));

        JsonNode travel = api.startPlan(api.registerStudent(uniqueEmail("plan-travel-reason")),
                goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of()), SKIPPED_CHECK);
        assertThat(travel.path("goal").path("title").isNull()).isTrue();
    }

    @Test
    void anAmbitiousDeadlineGetsAFirstMilestone() throws Exception {
        String email = uniqueEmail("plan-ambitious");
        String token = api.registerStudent(email);
        String deadline = clock.today().plusDays(10).toString();
        Map<String, Object> goal = goal("TRAVEL",
                List.of("ORDER_FOOD", "ASK_DIRECTIONS", "GO_SHOPPING"), "UNDER_30_MIN", List.of());
        goal.put("deadline", deadline);
        JsonNode plan = api.startPlan(token, goal, SKIPPED_CHECK);

        assertThat(plan.path("milestone").path("date").asText()).isEqualTo(deadline);
        assertThat(plan.path("milestone").path("stepPositions").size()).isPositive();
        Long studentId = studentProfile(email).getId();
        assertThat(plansOf(studentId))
                .singleElement()
                .satisfies(saved -> assertThat(saved.getMilestoneWeek()).isEqualTo(2));
        // 10 days are 2 calendar weeks; the Learn steps after the milestone come later.
        assertThat(plan.path("weeks").path("total").asInt()).isEqualTo(2);
        assertThat(plan.path("weeks").path("content").asInt()).isGreaterThan(2);
        mockMvc.perform(api.authGet(PLAN + "/overview", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.plan.milestoneDate").value(deadline))
                .andExpect(jsonPath("$.data.plan.totalWeeks").value(2));
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.plan.milestoneDate").value(deadline));
    }

    /** From the day after the first milestone the plan works towards the goal itself, on every page. */
    @Test
    void aPassedMilestoneNoLongerStandsForTheGoal() throws Exception {
        String email = uniqueEmail("plan-milestone-passed");
        String token = api.registerStudent(email);
        api.startPlan(token, goal("TRAVEL", List.of("ORDER_FOOD"), "UNDER_30_MIN", List.of()), SKIPPED_CHECK);
        LearningPlan saved = activePlan(email);
        saved.setMilestoneWeek(1);
        saved.setStartsOn(clock.today().minusDays(6));
        planRepository.save(saved);
        assertThat(home(token).path("plan").path("milestoneDate").asText()).isEqualTo(clock.today().toString());

        saved = activePlan(email);
        saved.setStartsOn(clock.today().minusDays(7));
        planRepository.save(saved);
        assertThat(home(token).path("plan").path("milestoneDate").isNull()).isTrue();
        assertThat(plan(token).path("milestone").isNull()).isTrue();
    }

    /** The first milestone is what fits before the date: finishing it in time is not falling behind. */
    @Test
    void aMilestonePlanIsMeasuredByThePaceOfItsLessons() throws Exception {
        String email = uniqueEmail("plan-milestone-pace");
        String token = api.registerStudent(email);
        Map<String, Object> goal = goal("TRAVEL",
                List.of("INTRODUCE_MYSELF", "ORDER_FOOD", "ASK_DIRECTIONS"), "UNDER_30_MIN", List.of());
        goal.put("deadline", clock.today().plusDays(14).toString());
        JsonNode built = api.startPlan(token, goal, SKIPPED_CHECK);
        List<Integer> milestone = new ArrayList<>();
        built.path("milestone").path("stepPositions").forEach(position -> milestone.add(position.asInt()));
        List<Long> lessonIds = requiredLessonIds(token, built);
        long lessons = learnSteps(built).filter(step -> milestone.contains(step.path("position").asInt()))
                .mapToLong(step -> step.path("lessonCount").asLong()).sum();
        finishLessons(email, lessonIds.subList(0, (int) lessons), LocalDateTime.now().minusHours(1));

        LearningPlan saved = activePlan(email);
        // The first day of its second week, so no missed day of this week decides the status.
        saved.setStartsOn(clock.today().minusDays(7));
        saved.setDeadline(clock.today().plusDays(7));
        planRepository.save(saved);
        JsonNode plan = plan(token);
        assertThat(plan.path("progress").path("status").asText()).isEqualTo("ON_TRACK");
        // It is reached a week early, and more units follow: what counts now is the goal itself, on every page.
        assertThat(plan.path("progress").path("percent").asInt()).isLessThan(100);
        assertThat(plan.path("milestone").isNull()).isTrue();
        assertThat(home(token).path("plan").path("milestoneDate").isNull()).isTrue();
    }

    /** The goal date itself ends the plan, not the end of the week it falls in. */
    @Test
    void halfAPlanOnItsGoalDateIsBehind() throws Exception {
        String email = uniqueEmail("plan-goal-date");
        String token = api.registerStudent(email);
        Map<String, Object> goal = goal("TRAVEL", List.of("INTRODUCE_MYSELF"), "HOURS_2_PLUS", List.of());
        goal.put("deadline", clock.today().plusDays(8).toString());
        JsonNode built = api.startPlan(token, goal, SKIPPED_CHECK);
        List<Long> lessonIds = requiredLessonIds(token, built);
        finishLessons(email, lessonIds.subList(0, lessonIds.size() / 2), LocalDateTime.now().minusHours(1));
        LearningPlan saved = activePlan(email);
        saved.setStartsOn(clock.today().minusDays(7));
        saved.setDeadline(clock.today());
        saved.setTotalWeeks(2);
        saved.setContentWeeks(1);
        planRepository.save(saved);
        assertThat(plan(token).path("progress").path("status").asText()).isEqualTo("BEHIND");
    }

    /** What is finished has no place in the next plan: not a class, and with every lesson done not even a new plan. */
    @Test
    void aNewGoalPlansOnlyWhatIsLeft() throws Exception {
        String email = uniqueEmail("plan-next");
        String token = api.registerStudent(email);
        String admin = api.adminToken();
        api.startTravelPlan(token);
        try (TemporaryClass taken = temporaryPublishedClass(admin, "Travel stories " + uniqueSuffix());
                TemporaryClass finished = temporaryPublishedClass(admin, "Finished travel " + uniqueSuffix())) {
            api.join(token, taken.id());
            api.join(token, finished.id());
            finishClass(email, finished.id());
            Map<String, Object> next = goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of());
            JsonNode rebuilt = updateGoal(token, next, 200);
            assertThat(rebuilt.path("steps")).anyMatch(step -> isClass(step, taken.id()));
            assertThat(rebuilt.path("steps")).noneMatch(step -> isClass(step, finished.id()));
            // Leaving it does not make it something to do again.
            leave(token, finished.id());
            assertThat(updateGoal(token, next, 200).path("steps")).anyMatch(step -> isClass(step, taken.id()))
                    .noneMatch(step -> isClass(step, finished.id()));

            // Level 1 done: the next goal reaches into the level after the next unit's, as for a learner placed there.
            List<LearnLesson> path = learnLessonRepository.findPathInOrder().stream()
                    .filter(lesson -> lesson.getLessonKind() != LearnLessonKind.BONUS).toList();
            finishLessons(email, path.stream().filter(lesson -> lesson.getUnit().getPathLevel() == 1)
                    .map(LearnLesson::getId).toList(), LocalDateTime.now().minusDays(1));
            JsonNode second = updateGoal(token, goal("TRAVEL", List.of("GET_AROUND"), "HOURS_1_TO_2", List.of()), 200);
            assertThat(learnUnitNumbers(second)).startsWith(5).contains(9);
            assertThat(second.required("pathFinished").asBoolean(true)).isFalse();

            finishLessons(email, path.stream().filter(lesson -> lesson.getUnit().getPathLevel() > 1)
                    .map(LearnLesson::getId).toList(), LocalDateTime.now().minusHours(1));
            // Lessons of a joined class are still something to plan for.
            assertThat(plan(token).required("pathFinished").asBoolean(true)).isFalse();
            finishClass(email, taken.id());
            assertThat(plan(token).required("pathFinished").asBoolean()).isTrue();
            Long before = activePlan(email).getId();
            JsonNode refused = updateGoal(token, goal("WORK", List.of("SMALL_TALK"), "HOURS_1_TO_2", List.of()), 400);
            assertThat(refused.path("message").asText()).startsWith("You have finished every lesson on your path.");
            assertThat(activePlan(email).getId()).isEqualTo(before);

            // A higher level after that is kept with the finished plan instead of an empty one.
            JsonNode check = retake(token, finishCheck(token, "NEW_TO_MANDARIN"));
            assertThat(check.path("level").asText()).isNotEqualTo("NEW_TO_MANDARIN");
            assertThat(check.required("changed").asBoolean(true)).isFalse();
            assertThat(check.required("pathFinished").asBoolean()).isTrue();
            JsonNode kept = plan(token);
            assertThat(activePlan(email).getId()).isEqualTo(before);
            assertThat(kept.path("progress").path("status").asText()).isEqualTo("COMPLETE");
            assertThat(kept.path("level").path("placed").asText()).isEqualTo(check.path("level").asText());
            assertThat(activePlan(email).isHeadStart()).isTrue();
            assertThat(kept.path("level").required("targetReached").asBoolean()).isTrue();

            // Nor does a goal change empty it when no unit is published at that level.
            List<Long> top = jdbc.queryForList("select id from learn_units where publish_status = 'PUBLISHED' and path_level >= ?",
                    Long.class, MandarinLevel.valueOf(check.path("level").asText()).hsk());
            String publish = "update learn_units set publish_status = ? where id = ?";
            try {
                top.forEach(id -> jdbc.update(publish, "DRAFT", id));
                updateGoal(token, goal("WORK", List.of("SMALL_TALK"), "HOURS_1_TO_2", List.of()), 400);
            } finally {
                top.forEach(id -> jdbc.update(publish, "PUBLISHED", id));
            }
            assertThat(activePlan(email).getId()).isEqualTo(before);
        }
    }

    /**
     * What a learner finished in a class is not taken back by leaving it: the running plan keeps the step as done with
     * its lessons, nothing suggests the class again, and Home does not start over. One more lesson opens the class again.
     */
    @Test
    void aFinishedClassStaysDoneInTheRunningPlanAfterLeavingIt() throws Exception {
        String email = uniqueEmail("plan-left-class");
        String token = api.registerStudent(email);
        String admin = api.adminToken();
        String membership = "/api/v1/students/classes/catalogue/membership";
        try (TemporaryClass course = temporaryPublishedClass(admin, "Travel stories " + uniqueSuffix())) {
            api.join(token, course.id());
            api.startTravelPlan(token);
            finishClass(email, course.id());
            JsonNode joined = stepFor(plan(token), course.id());
            int percent = plan(token).path("progress").path("percent").asInt();
            assertThat(percent).isPositive();
            leave(token, course.id());

            JsonNode left = stepFor(plan(token), course.id());
            assertThat(left.required("joined").asBoolean(true)).isFalse();
            assertThat(left.required("status").asText()).isEqualTo("DONE");
            for (String count : List.of("lessonCount", "completedCount", "percent")) {
                assertThat(left.required(count).asInt()).as(count).isPositive().isEqualTo(joined.required(count).asInt());
            }
            JsonNode home = home(token);
            assertThat(home.required("firstTime").asBoolean(true)).isFalse();
            assertThat(home.path("plan").path("percent").asInt()).isEqualTo(percent);
            assertThat(home.at("/plan/optionalClass/classId").asLong()).isNotEqualTo(course.id());
            assertThat(getOk(membership, token).path("plannedClassIds").valueStream().map(JsonNode::asLong))
                    .doesNotContain(course.id());
            mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, Map.of("classId", course.id())))
                    .andExpect(status().isBadRequest());

            api.publishedLesson(admin, jdbc.queryForObject("select min(id) from learning_modules where course_package_id = ?",
                    Long.class, course.id()), "One more story");
            JsonNode open = stepFor(plan(token), course.id());
            assertThat(open.required("status").asText()).isEqualTo("OPTIONAL");
            assertThat(open.required("lessonCount").asInt(-1)).isZero();
            assertThat(getOk(membership, token).path("plannedClassIds").valueStream().map(JsonNode::asLong))
                    .contains(course.id());
        }
    }

    /** A level that has no lesson left never replaces a plan that still has some below it. */
    @Test
    void aHigherLevelWithNothingLeftKeepsThePlanAndItsUnfinishedLessons() throws Exception {
        String email = uniqueEmail("plan-below");
        String token = api.registerStudent(email);
        JsonNode started = startElementaryPlan(token);
        finishLevelFour(email);
        assertThePathBelowIsKept(token, started);
    }

    /** Nor does the class the learner is in: its lessons are no reason to drop the ones left on the path. */
    @Test
    void aJoinedClassDoesNotReplaceTheLessonsLeftBelowTheNewLevel() throws Exception {
        String email = uniqueEmail("plan-below-class");
        String token = api.registerStudent(email);
        try (TemporaryClass joined = temporaryPublishedClass(api.adminToken(), "Below the level " + uniqueSuffix())) {
            api.join(token, joined.id());
            JsonNode started = startElementaryPlan(token);
            finishLevelFour(email);
            assertThePathBelowIsKept(token, started);
        }
    }

    /** A level without a published unit has no lesson to plan either. */
    @Test
    void aLevelWithNoPublishedUnitKeepsThePlanAndItsUnfinishedLessons() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-below-empty"));
        JsonNode started = startElementaryPlan(token);
        List<Long> top = jdbc.queryForList("select id from learn_units where publish_status = 'PUBLISHED' and path_level >= 4",
                Long.class);
        assertThat(top).isNotEmpty();
        String publish = "update learn_units set publish_status = ? where id = ?";
        try {
            top.forEach(id -> jdbc.update(publish, "DRAFT", id));
            assertThePathBelowIsKept(token, started);
        } finally {
            top.forEach(id -> jdbc.update(publish, "PUBLISHED", id));
        }
    }

    private JsonNode startElementaryPlan(String token) throws Exception {
        return api.startPlan(token, goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of()),
                Map.of("selfLevel", "ELEMENTARY", "skipped", true, "answers", List.of()));
    }

    private void finishLevelFour(String email) {
        finishLessons(email, learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getUnit().getPathLevel() == 4)
                .map(LearnLesson::getId).toList(), LocalDateTime.now().minusDays(1));
    }

    /** The learner reaches level 4 from a plan that starts at 3: Units 9 and 10 stay the path, with a new goal too. */
    private void assertThePathBelowIsKept(String token, JsonNode started) throws Exception {
        JsonNode check = retake(token, finishCheck(token, "ELEMENTARY"));
        assertThat(check.path("level").asText()).isEqualTo("INTERMEDIATE");
        assertThat(check.required("changed").asBoolean(true)).isFalse();
        assertThat(check.required("pathFinished").asBoolean(true)).isFalse();
        JsonNode kept = plan(token);
        assertThat(kept.path("id").asLong()).isEqualTo(started.path("id").asLong());
        assertThat(kept.path("level").path("placed").asText()).isEqualTo("INTERMEDIATE");
        assertThat(learnUnitNumbers(kept)).startsWith(9, 10);
        assertThat(kept.required("pathFinished").asBoolean(true)).isFalse();
        assertThat(home(token).path("next").path("unitNumber").asInt()).isEqualTo(9);

        // A new goal goes on with those lessons too, not with an empty plan.
        JsonNode next = updateGoal(token, goal("WORK", List.of("SMALL_TALK"), "HOURS_1_TO_2", List.of()), 200);
        assertThat(learnUnitNumbers(next)).isEqualTo(learnUnitNumbers(kept).stream().filter(number -> number > 0).toList());
        assertThat(next.path("progress").path("status").asText()).isNotEqualTo("NO_LESSONS");
        assertThat(home(token).path("next").path("unitNumber").asInt()).isEqualTo(9);
    }

    /** The levels before the plan's start are optional review: they neither hold up the end of the path nor a new goal. */
    @Test
    void thePathCanBeFinishedWithTheOptionalLevelsStillOpen() throws Exception {
        String email = uniqueEmail("plan-above");
        String token = api.registerStudent(email);
        api.startPlan(token, goal("TRAVEL", List.of("ORDER_FOOD"), "UNDER_30_MIN", List.of()),
                Map.of("selfLevel", "INTERMEDIATE", "skipped", true, "answers", List.of()));
        assertThat(plan(token).required("pathFinished").asBoolean(true)).isFalse();
        finishLessons(email, learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getUnit().getPathLevel() >= 4).map(LearnLesson::getId).toList(),
                LocalDateTime.now().minusHours(1));

        assertThat(plan(token).required("pathFinished").asBoolean()).isTrue();
        mockMvc.perform(api.authGet("/api/v1/students/home", token))
                .andExpect(jsonPath("$.data.plan.pathFinished").value(true));
        updateGoal(token, goal("WORK", List.of("SMALL_TALK"), "HOURS_1_TO_2", List.of()), 400);
    }

    private static boolean isClass(JsonNode step, Long classId) {
        return "CLASS".equals(step.path("kind").asText()) && step.path("refId").asLong() == classId;
    }

    private static JsonNode stepFor(JsonNode plan, Long classId) {
        return plan.path("steps").valueStream().filter(step -> isClass(step, classId)).findFirst().orElseThrow();
    }

    private void leave(String token, Long classId) throws Exception {
        mockMvc.perform(api.authPost("/api/v1/students/classes/" + classId + "/leave", token)).andExpect(status().isOk());
    }

    private JsonNode updateGoal(String token, Map<String, Object> goal, int status) throws Exception {
        MvcResult result = mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of("goal", goal, "language", "en")))
                .andExpect(status().is(status)).andReturn();
        return status == 200 ? api.data(result) : objectMapper.readTree(result.getResponse().getContentAsString());
    }

    /** Every activity and quiz of the class, as the learner would finish them, and the lesson progress stored with them. */
    private void finishClass(String email, Long classId) {
        Long student = studentProfile(email).getId();
        for (String table : List.of("flashcards", "tracing_exercises", "matching_games")) {
            String type = Map.of("flashcards", "FLASHCARDS", "tracing_exercises", "TRACING", "matching_games", "MATCHING").get(table);
            jdbc.update("insert into class_activity_completions (student_id, activity_type, activity_id, lesson_id,"
                    + " times_completed, completed_at, created_at, updated_at)"
                    + " select ?, ?, a.id, a.lesson_id, 1, now(6), now(6), now(6) from " + table + " a join lessons l on l.id = a.lesson_id"
                    + " join learning_modules m on m.id = l.module_id where m.course_package_id = ?", student, type, classId);
        }
        jdbc.update("insert into quiz_attempts (student_id, quiz_id, submitted, score, max_score, completed_at, created_at, updated_at)"
                + " select ?, q.id, true, 1, 1, now(6), now(6), now(6) from quizzes q join lessons l on l.id = q.lesson_id"
                + " join learning_modules m on m.id = l.module_id where m.course_package_id = ?", student, classId);
        jdbc.update("insert into lesson_progress (student_id, lesson_id, version, completed, completed_at, last_accessed_at,"
                + " created_at, updated_at) select ?, l.id, 0, true, now(6), now(6), now(6), now(6) from lessons l"
                + " join learning_modules m on m.id = l.module_id where m.course_package_id = ?", student, classId);
    }

    /**
     * Setup saves a draft that "Edit goal" can rebuild. Home and My learning plan see it after "Start my path".
     * Starting it twice keeps the same plan and daily XP goal.
     */
    @Test
    void theSetupsDraftBecomesActiveOnlyWhenTheLearnerStartsIt() throws Exception {
        String email = uniqueEmail("plan-confirm");
        String token = api.registerStudent(email);
        JsonNode draft = buildDraft(token, goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of()));
        assertThat(draft.path("goal").path("reason").asText()).isEqualTo("TRAVEL");
        mockMvc.perform(api.authGet(PLAN, token)).andExpect(status().isOk()).andExpect(jsonPath("$.data").doesNotExist());
        mockMvc.perform(api.authGet(PLAN + "/overview", token)).andExpect(status().isOk()).andExpect(jsonPath("$.data.plan").doesNotExist());
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.setupState").value("NOT_STARTED"))
                .andExpect(jsonPath("$.data.plan").doesNotExist());

        // "Edit goal" before starting: the draft is rebuilt, still waiting.
        var edit = Map.of("goal", goal("WORK", List.of("GREET_CUSTOMERS"), "MINUTES_30_TO_60", List.of()),
                "basePlanId", draft.path("id").asLong(), "operationId", UUID.randomUUID(), "draftOnly", true);
        JsonNode edited = api.data(mockMvc.perform(api.jsonPut(PLAN + "/goal", token, edit))
                .andExpect(status().isOk())
                .andReturn());
        long editedId = edited.path("id").asLong();
        assertThat(editedId).isPositive().isNotEqualTo(draft.path("id").asLong());
        mockMvc.perform(api.jsonPut(PLAN + "/goal", token, edit))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(editedId));
        mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of("goal", edit.get("goal"),
                        "basePlanId", draft.path("id").asLong(), "operationId", UUID.randomUUID())))
                .andExpect(status().isConflict());
        assertThat(edited.path("goal").path("reason").asText()).isEqualTo("WORK");
        assertThat(edited.path("pace").path("key").asText()).isEqualTo("MINUTES_30_TO_60");
        Long studentId = studentProfile(email).getId();
        assertThat(plansOf(studentId))
                .singleElement()
                .satisfies(plan -> {
                    assertThat(plan.isConfirmed()).isFalse();
                    assertThat(plan.isActive()).isFalse();
                });
        mockMvc.perform(api.authGet(PLAN, token)).andExpect(status().isOk()).andExpect(jsonPath("$.data").doesNotExist());

        JsonNode started = confirmDraft(token, editedId);
        assertThat(started.path("goal").path("reason").asText()).isEqualTo("WORK");
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.setupState").value("COMPLETED"))
                .andExpect(jsonPath("$.data.plan.reason").value("WORK"));
        mockMvc.perform(api.authPost(PLAN + "/confirm", token).param("basePlanId", Long.toString(editedId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.goal.reason").value("WORK"));
        mockMvc.perform(api.authPost(PLAN + "/confirm", token).param("basePlanId", draft.path("id").asText()))
                .andExpect(status().isConflict());
        assertThat(activePlan(email).isConfirmed()).isTrue();
        mockMvc.perform(api.authGet("/api/v1/students/daily-goal", token))
                .andExpect(jsonPath("$.data.dailyGoalXp").value(20));
    }

    @Test
    void pendingSetupChangesCannotEditTheSamePlanAfterAnotherTabStartsIt() throws Exception {
        String email = uniqueEmail("plan-late-draft");
        String token = api.registerStudent(email);
        long id = buildDraft(token, goal("TRAVEL", List.of(), "HOURS_1_TO_2", List.of())).required("id").asLong();
        mockMvc.perform(api.authPost(PLAN + "/confirm", token)).andExpect(status().isOk());

        mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of(
                        "goal", goal("WORK", List.of(), "MINUTES_30_TO_60", List.of()),
                        "basePlanId", id, "draftOnly", true, "operationId", UUID.randomUUID())))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, Map.of("draftOnly", true))
                        .param("basePlanId", Long.toString(id)))
                .andExpect(status().isConflict());
        assertThat(activePlan(email).getId()).isEqualTo(id);
    }

    /** "Set up later" after the plan was built removes it; there is then nothing to start. */
    @Test
    void settingUpLaterAfterBuildingDiscardsThePlan() throws Exception {
        String email = uniqueEmail("plan-discard");
        String token = api.registerStudent(email);
        JsonNode built = buildDraft(token, goal("TRAVEL", List.of("ORDER_FOOD"), "UNDER_30_MIN", List.of()));

        String draftId = built.path("id").asText();
        mockMvc.perform(api.authPost(PLAN + "/skip", token).param("basePlanId", draftId)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(PLAN + "/skip", token).param("basePlanId", draftId)).andExpect(status().isOk());

        Long studentId = studentProfile(email).getId();
        assertThat(plansOf(studentId))
                .isEmpty();
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.setupState").value("SKIPPED"));
        mockMvc.perform(api.authPost(PLAN + "/confirm", token))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Build your learning plan first."));
    }

    @Test
    void startingAnUndatedDraftTomorrowMovesOnlyTheStartDate() throws Exception {
        String email = uniqueEmail("plan-flexible");
        String token = api.registerStudent(email);
        JsonNode draft = buildDraft(token, goal("TRAVEL", List.of("ORDER_FOOD"), "UNDER_30_MIN", List.of()));
        long id = draft.required("id").asLong();
        jdbc.update("update learning_plans set starts_on = ? where id = ?", clock.today().minusDays(1), id);

        JsonNode started = confirmDraft(token, id);
        assertThat(activePlan(email).getStartsOn()).isEqualTo(clock.today());
        assertThat(started.required("weeks")).isEqualTo(draft.required("weeks"));
        assertThat(started.required("steps")).isEqualTo(draft.required("steps"));
    }

    @Test
    void startingADraftTomorrowUsesOnlyTheStudyTimeLeftBeforeTheDeadline() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-overnight"));
        var goal = goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_2_PLUS", List.of());
        goal.put("deadline", clock.today().plusDays(3).toString());
        JsonNode draft = buildDraft(token, goal);
        // Units 1–3 need 246 minutes with practice. Three days fit, two days no longer do.
        assertThat(draft.required("milestone").isNull()).isTrue();
        long id = draft.required("id").asLong();
        jdbc.update("update learning_plans set starts_on = ?, deadline = ? where id = ?",
                clock.today().minusDays(1), clock.today().plusDays(2), id);

        JsonNode started = confirmDraft(token, id);
        assertThat(started.required("id").asLong()).isEqualTo(id);
        assertThat(started.at("/milestone/date").asText()).isEqualTo(clock.today().plusDays(2).toString());
        assertThat(started.at("/weeks/content").asInt()).isEqualTo(2);
        assertThat(learnSteps(started).map(step -> step.required("weekTo").asInt())).containsExactly(1, 1, 2);
        assertThat(started.required("steps").valueStream().map(step -> step.required("refId")))
                .containsExactlyElementsOf(draft.required("steps").valueStream().map(step -> step.required("refId")).toList());
    }

    @Test
    void aWithdrawnUnitKeepsItsPlaceWhenTheDraftStartsTheNextDay() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-withdrawn"));
        var goal = goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_2_PLUS", List.of());
        goal.put("deadline", clock.today().plusDays(8).toString());
        JsonNode draft = buildDraft(token, goal);
        long id = draft.required("id").asLong();
        long unitId = learnSteps(draft).findFirst().orElseThrow().required("refId").asLong();
        jdbc.update("update learning_plans set starts_on = ?, deadline = ? where id = ?",
                clock.today().minusDays(1), clock.today().plusDays(7), id);
        String setStatus = "update learn_units set publish_status = ? where id = ?";
        jdbc.update(setStatus, "DRAFT", unitId);
        try {
            JsonNode started = confirmDraft(token, id);
            assertThat(started.at("/weeks/total").asInt()).isOne();
            assertThat(started.at("/weeks/content")).isEqualTo(draft.at("/weeks/content"));
            assertThat(learnSteps(started).findFirst().orElseThrow().required("status").asText()).isEqualTo("UNAVAILABLE");
            assertThat(learnSteps(started).map(step -> step.required("refId")))
                    .containsExactlyElementsOf(learnSteps(draft).map(step -> step.required("refId")).toList());
            assertThat(confirmDraft(token, id).required("steps")).isEqualTo(started.required("steps"));
        } finally {
            jdbc.update(setStatus, "PUBLISHED", unitId);
        }
    }

    @Test
    void aPlanBuiltMoreThanADayAgoIsNotStarted() throws Exception {
        String email = uniqueEmail("plan-stale");
        String token = api.registerStudent(email);
        buildDraft(token, goal("TRAVEL", List.of("ORDER_FOOD"), "UNDER_30_MIN", List.of()));
        Long studentId = studentProfile(email).getId();
        LearningPlan draft = planRepository.findFirstByStudentIdAndConfirmedFalseOrderByVersionDesc(studentId)
                .orElseThrow();
        // Bound as a Timestamp, as Hibernate binds it (created_at is not updatable through the entity).
        jdbc.update("update learning_plans set created_at = ? where id = ?",
                Timestamp.valueOf(LocalDateTime.now().minusDays(2)), draft.getId());

        mockMvc.perform(api.authPost(PLAN + "/confirm", token))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This plan was built more than a day ago. Build it again."));
        mockMvc.perform(api.authGet(PLAN, token)).andExpect(status().isOk()).andExpect(jsonPath("$.data").doesNotExist());
    }

    /**
     * Days of this plan week before today without the daily goal are named on Home ("You missed your daily goal on 2 days
     * this week"); a plan that trails the time passed is then behind.
     */
    @Test
    void daysOfThisPlanWeekWithoutTheDailyGoalAreDaysBehind() throws Exception {
        String email = uniqueEmail("plan-behind");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        LearningPlan saved = activePlan(email);
        // Only one of Home's two goal days falls in the plan week that began three days ago.
        LocalDate today = clock.today();
        saved.setStartsOn(today.minusDays(10));
        planRepository.save(saved);
        StudentProfile student = studentProfile(email);
        for (int daysAgo : List.of(4, 2)) {
            LocalDate day = today.minusDays(daysAgo);
            PointsTransaction goal = new PointsTransaction();
            goal.setStudent(student);
            goal.setPointsDelta(5);
            goal.setReason("Daily goal reached");
            goal.setSourceType(XpService.SOURCE_DAILY_GOAL);
            goal.setSourceId(day.toEpochDay());
            goal.setCreatedAt(clock.startOf(day).plusHours(12));
            pointsTransactionRepository.save(goal);
        }

        mockMvc.perform(api.authGet("/api/v1/students/home", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.today.week[2].goalReached").value(true))
                .andExpect(jsonPath("$.data.today.week[4].goalReached").value(true))
                .andExpect(jsonPath("$.data.plan.daysBehind").value(2));
        mockMvc.perform(api.authGet(PLAN + "/overview", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.plan.week").value(2))
                .andExpect(jsonPath("$.data.plan.daysBehind").value(2))
                .andExpect(jsonPath("$.data.plan.status").value("BEHIND"));
        JsonNode plan = plan(token);
        assertThat(plan.path("progress").path("daysThisWeek").asInt()).isEqualTo(1);
        assertThat(plan.path("progress").path("daysBehind").asInt()).isEqualTo(2);
    }

    /** Days without the goal are not a warning for whoever has done more than the days so far ask for. */
    @Test
    void aLearnerAheadOfThePlanIsNotBehindForRestDays() throws Exception {
        String email = uniqueEmail("plan-ahead");
        String token = api.registerStudent(email);
        JsonNode built = api.startTravelPlan(token);
        LearningPlan saved = activePlan(email);
        saved.setStartsOn(clock.today().minusDays(3));
        planRepository.save(saved);
        assertThat(plan(token).path("progress").path("daysBehind").asInt()).isEqualTo(3);

        List<Long> lessonIds = requiredLessonIds(token, built);
        finishLessons(email, lessonIds.subList(0, lessonIds.size() * 3 / 4), LocalDateTime.now().minusDays(2));
        JsonNode progress = plan(token).path("progress");
        assertThat(progress.path("percent").asInt()).isBetween(50, 99);
        assertThat(progress.required("daysBehind").asInt()).isZero();
        assertThat(progress.path("status").asText()).isEqualTo("ON_TRACK");
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(jsonPath("$.data.plan.status").value("ON_TRACK"))
                .andExpect(jsonPath("$.data.plan.daysBehind").value(0));
    }

    /** Done as much as the days so far ask for, although the percentage shown is a little less. */
    @Test
    void aLearnerExactlyOnPaceIsNotBehindBecauseThePercentageIsRounded() throws Exception {
        String email = uniqueEmail("plan-on-pace");
        String token = api.registerStudent(email);
        JsonNode built = api.startTravelPlan(token);
        List<Long> lessonIds = requiredLessonIds(token, built);
        int total = learnSteps(built).mapToInt(step -> step.path("lessonCount").asInt()).sum();
        int done = IntStream.range(2, total).filter(count -> count * 100 % total > 0 && count * 200 % (total * 2) < total)
                .findFirst().orElseThrow();
        finishLessons(email, lessonIds.subList(0, done), LocalDateTime.now().minusDays(6));
        // One lesson a day: as many days have passed as lessons are done, then one day more.
        for (var status : List.of("ON_TRACK", "BEHIND")) {
            LearningPlan saved = activePlan(email);
            saved.setStartsOn(clock.today().minusDays("BEHIND".equals(status) ? done + 1 : done));
            saved.setDeadline(saved.getStartsOn().plusDays(total));
            saved.setTotalWeeks(Math.ceilDiv(total, 7));
            saved.setContentWeeks(saved.getTotalWeeks());
            planRepository.save(saved);
            JsonNode progress = plan(token).path("progress");
            assertThat(progress.path("percent").asInt()).isEqualTo(done * 100 / total);
            assertThat(progress.path("status").asText()).isEqualTo(status);
        }
    }

    /** Staying away does not become better on the first day of a plan week, or on a plan so long that a day is under 1%. */
    @Test
    void aLearnerWhoStaysAwayIsBehindEveryDay() throws Exception {
        String email = uniqueEmail("plan-away");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        LearningPlan saved = activePlan(email);
        saved.setTotalWeeks(52);
        saved.setContentWeeks(8);
        saved.setDeadline(null);
        // Day 2, the first day of the second week, and the day after it.
        for (int daysAgo : List.of(1, 7, 8)) {
            saved.setStartsOn(clock.today().minusDays(daysAgo));
            saved = planRepository.save(saved);
            JsonNode progress = plan(token).path("progress");
            assertThat(progress.path("status").asText()).as("after %d days", daysAgo).isEqualTo("BEHIND");
            assertThat(progress.required("daysBehind").asInt()).isEqualTo(daysAgo % 7);
        }
    }

    /** "This week" and Home name the same class lesson, whichever class was joined last. */
    @Test
    void homeContinuesThePlansClassBeforeOneJoinedLater() throws Exception {
        String email = uniqueEmail("plan-two-classes");
        String token = api.registerStudent(email);
        String admin = api.adminToken();
        try (TemporaryClass planned = temporaryPublishedClass(admin, "Travel stories " + uniqueSuffix());
                TemporaryClass other = temporaryPublishedClass(admin, "Another subject " + uniqueSuffix())) {
            api.join(token, planned.id());
            JsonNode built = api.startTravelPlan(token);
            assertThat(built.path("steps")).anyMatch(step -> isClass(step, planned.id()));
            api.join(token, other.id());

            assertThat(home(token).at("/nextClass/classId").asLong()).isEqualTo(planned.id());
            finishClass(email, planned.id());
            assertThat(home(token).at("/nextClass/classId").asLong()).isEqualTo(other.id());
        }
    }

    @Test
    void aPlanStillOpensWhenAPlatformZoneChangeMovesTodayBeforeItsStart() throws Exception {
        String email = uniqueEmail("plan-day-before-start");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        LearningPlan plan = activePlan(email);
        plan.setStartsOn(clock.today().plusDays(1));
        planRepository.save(plan);

        mockMvc.perform(api.authGet(PLAN, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.weeks.current").value(1))
                .andExpect(jsonPath("$.data.progress.daysThisWeek").value(0))
                .andExpect(jsonPath("$.data.progress.daysBehind").value(0));
    }

    @Test
    void retryingABuildReturnsTheSameDraftAndCannotReviveItAfterDiscard() throws Exception {
        String token = api.registerStudent(uniqueEmail("retry-build"));
        var request = Map.of("goal", goal("TRAVEL", List.of(), "HOURS_1_TO_2", List.of()),
                "levelCheck", SKIPPED_CHECK, "operationId", UUID.randomUUID());
        JsonNode draft = api.data(mockMvc.perform(api.jsonPost(PLAN, token, request))
                .andExpect(status().isOk()).andReturn());
        long id = draft.required("id").asLong();
        mockMvc.perform(api.jsonPost(PLAN, token, request))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(id));
        mockMvc.perform(api.authPost(PLAN + "/skip", token).param("basePlanId", Long.toString(id)))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(PLAN, token, request)).andExpect(status().isConflict());
        mockMvc.perform(api.authGet(PLAN + "?includeDraft=true", token)).andExpect(jsonPath("$.data").doesNotExist());
    }

    @Test
    void retakeRetriesKeepTheSavedResultAndCheckTimeAfterALostResponse() throws Exception {
        String email = uniqueEmail("retry-retake");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        for (boolean changesLevel : List.of(true, false)) {
            LearningPlan before = activePlan(email);
            FinishedCheck check = finishCheck(token, before.getPlacedLevel().name());
            Map<String, Object> request = Map.of("answers", check.answers(), "runToken", check.runToken(),
                    "basePlanId", before.getId(), "operationId", UUID.randomUUID());
            JsonNode result = retake(token, request);
            assertThat(result.required("changed").asBoolean()).isEqualTo(changesLevel);
            LearningPlan saved = activePlan(email);
            assertThat(retake(token, request)).isEqualTo(result);
            assertThat(activePlan(email).getLevelCheckedAt()).isEqualTo(saved.getLevelCheckedAt());
            assertThat(overview(token).path("plan").required("id").asLong()).isEqualTo(saved.getId());
        }
    }

    @Test
    void aRetakeStartedOnAnOlderPlanCannotRebuildANewerGoalAtTheSameLevel() throws Exception {
        String token = api.registerStudent(uniqueEmail("stale-retake"));
        long id = api.startTravelPlan(token).required("id").asLong();
        FinishedCheck check = finishCheck(token, "NEW_TO_MANDARIN");
        mockMvc.perform(api.jsonPut(PLAN + "/goal", token,
                        Map.of("goal", goal("WORK", List.of(), "UNDER_30_MIN", List.of()))))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(PLAN + "/level-check", token, Map.of(
                        "answers", check.answers(), "runToken", check.runToken(), "basePlanId", id)))
                .andExpect(status().isConflict());
        assertThat(plan(token).path("level").path("placed").asText()).isEqualTo("NEW_TO_MANDARIN");
    }

    @Test
    void readingUsesMatchingAfterFlashcardsAndStopsSuggestingCompletedSets() throws Exception {
        String email = uniqueEmail("plan-reading");
        String token = api.registerStudent(email);
        api.startPlan(token, goal("TRAVEL", List.of(), "HOURS_1_TO_2", List.of("READING")), SKIPPED_CHECK);
        Long studentId = studentProfile(email).getId();
        assertThat(home(token).requiredAt("/plan/practice/type").asText()).isEqualTo("FLASHCARDS");
        jdbc.update("""
                insert into practice_completions
                    (student_id, practice_type, activity_id, correct_count, item_count, created_at, updated_at)
                select ?, 'FLASHCARDS', id, 1, 1, now(), now() from flashcards
                where lesson_id is null and content_status = 'PUBLISHED'
                """, studentId);
        JsonNode next = home(token).requiredAt("/plan/practice");
        assertThat(next.required("type").asText()).isEqualTo("MATCHING");
        JsonNode task = plan(token).required("thisWeek").valueStream()
                .filter(row -> "PRACTICE".equals(row.path("kind").asText())).findFirst().orElseThrow();
        assertThat(task.required("practiceType").asText()).isEqualTo("MATCHING");
        assertThat(task.required("practiceSetId")).isEqualTo(next.required("setId"));

        jdbc.update("""
                insert into practice_completions
                    (student_id, practice_type, activity_id, correct_count, item_count, created_at, updated_at)
                select ?, 'MATCHING', id, 1, 1, now(), now() from matching_games
                where lesson_id is null and content_status = 'PUBLISHED'
                """, studentId);
        assertThat(home(token).requiredAt("/plan/practice").isNull()).isTrue();
        assertThat(plan(token).path("thisWeek").findValuesAsText("kind")).doesNotContain("PRACTICE");
    }

    /** The setup promises practice "each week" for every skill the learner picks, not only for the first one. */
    @Test
    void eachFocusSkillHasItsPracticeInTheWeek() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-two-skills"));
        api.startPlan(token, goal("TRAVEL", List.of(), "HOURS_1_TO_2", List.of("READING", "WRITING")), SKIPPED_CHECK);
        assertThat(plan(token).required("thisWeek").valueStream()
                .filter(row -> "PRACTICE".equals(row.path("kind").asText()))
                .map(row -> row.required("practiceType").asText())).containsExactly("FLASHCARDS", "TRACING");
        assertThat(home(token).requiredAt("/plan/practice/type").asText()).isEqualTo("FLASHCARDS");
    }

    /**
     * A learner placed at HSK 3 is offered sets at that level or above it first, the nearest first, then the easier ones,
     * again the nearest first, and a set without a level last. Home, the plan, the Practice page and the set offered after
     * a finished one name the same set.
     */
    @Test
    void practiceSuggestionsStartAtTheLearnersLevel() throws Exception {
        String admin = api.adminToken();
        String email = uniqueEmail("practice-level");
        String token = api.registerStudent(email);
        List<Long> created = new ArrayList<>();
        try {
            for (Integer level : Arrays.asList(null, 5, 3)) {
                created.add(publishedCards(admin, level));
            }
            api.startPlan(token, goal("TRAVEL", List.of(), "HOURS_1_TO_2", List.of("READING")),
                    Map.of("selfLevel", "ELEMENTARY", "skipped", true, "answers", List.of()));
            Long travelWords = practiceSet(PracticeType.FLASHCARDS, "Travel Words").getId();
            Long campusWords = practiceSet(PracticeType.FLASHCARDS, "Campus Words").getId();
            Long offered = null;
            for (Long expected : List.of(created.get(2), created.get(1), travelWords, campusWords)) {
                assertThat(suggestedCards(token)).isEqualTo(expected);
                if (offered != null) {
                    assertThat(offered).isEqualTo(expected);
                }
                offered = finishCards(token, expected);
            }
            jdbc.update("""
                    insert into practice_completions
                        (student_id, practice_type, activity_id, correct_count, item_count, created_at, updated_at)
                    select ?, 'FLASHCARDS', id, 1, 1, now(), now() from flashcards
                    where lesson_id is null and content_status = 'PUBLISHED' and hsk_level is not null
                    """, studentProfile(email).getId());
            assertThat(suggestedCards(token)).isEqualTo(created.getFirst());
            assertThat(finishCards(token, created.getFirst())).isNull();
        } finally {
            created.forEach(id -> deletePracticeSet(PracticeType.FLASHCARDS, id));
        }
    }

    private Long publishedCards(String admin, Integer level) throws Exception {
        String library = "/api/v1/admin/practice-sets/flashcards";
        Map<String, Object> cards = new HashMap<>(Map.of("title", "Cards at HSK " + level + " " + uniqueSuffix(), "items",
                List.of(Map.of("hanzi", "会议", "meaning", "meeting"), Map.of("hanzi", "预算", "meaning", "budget"))));
        cards.put("hskLevel", level);
        Long id = api.id(mockMvc.perform(api.jsonPost(library, admin, cards)).andExpect(status().isOk()).andReturn());
        mockMvc.perform(api.authPost(library + "/" + id + "/publish", admin)).andExpect(status().isOk());
        return id;
    }

    /** The flashcard set the plan suggests, once Home, "This week" and the Practice page agree on it. */
    private Long suggestedCards(String token) throws Exception {
        long suggested = home(token).requiredAt("/plan/practice/setId").asLong();
        JsonNode task = plan(token).required("thisWeek").valueStream()
                .filter(row -> "PRACTICE".equals(row.path("kind").asText())).findFirst().orElseThrow();
        assertThat(task.required("practiceSetId").asLong()).isEqualTo(suggested);
        JsonNode opened = api.data(mockMvc.perform(api.authGet("/api/v1/students/practice/flashcards/sets", token)).andReturn())
                .required("sets").valueStream().filter(set -> !set.required("done").asBoolean()).findFirst().orElseThrow();
        assertThat(opened.required("id").asLong()).isEqualTo(suggested);
        return suggested;
    }

    /** Reviews every card "Got it" and returns the set offered next, or null. */
    private Long finishCards(String token, Long id) throws Exception {
        String path = "/api/v1/students/practice/flashcards/sets/" + id;
        List<Map<String, String>> ratings = api.data(mockMvc.perform(api.authGet(path, token)).andReturn())
                .required("items").valueStream()
                .map(card -> Map.of("itemKey", card.required("key").asText(), "answer", "GOT_IT")).toList();
        JsonNode next = api.data(mockMvc.perform(api.jsonPost(path + "/complete", token, Map.of("answers", ratings)))
                .andExpect(status().isOk()).andReturn()).required("nextSet");
        return next.isNull() ? null : next.required("id").asLong();
    }

    @Test
    void aNewGoalOrAChangedLevelMakesANewVersionAndKeepsTheOldOne() throws Exception {
        String email = uniqueEmail("plan-versions");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);

        JsonNode updated = api.data(mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of(
                        "goal", goal("WORK", List.of("GREET_CUSTOMERS", "SMALL_TALK"), "MINUTES_30_TO_60", List.of("SPEAKING")))))
                .andExpect(status().isOk())
                .andReturn());
        assertThat(updated.path("goal").path("reason").asText()).isEqualTo("WORK");
        assertThat(updated.path("level").path("placed").asText()).isEqualTo("NEW_TO_MANDARIN");
        Long studentId = studentProfile(email).getId();
        assertThat(plansOf(studentId))
                .hasSize(2)
                .filteredOn(plan -> plan.isActive())
                .singleElement()
                .satisfies(plan -> assertThat(plan.getVersion()).isEqualTo(2));

        // Retake: every answer right from NEW_TO_MANDARIN places the student higher, so the plan is rebuilt.
        FinishedCheck firstRetake = finishCheck(token, "NEW_TO_MANDARIN");
        JsonNode retake = retake(token, firstRetake);
        assertThat(retake.path("changed").asBoolean()).isTrue();
        assertThat(retake.path("level").asText()).isNotEqualTo("NEW_TO_MANDARIN");
        mockMvc.perform(api.authGet(PLAN + "/overview", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.plan.level").value(retake.path("level").asText()));

        // A second retake starting from the new placed level with the same outcome: level and plan version stay.
        FinishedCheck secondRetake = finishCheck(token, retake.path("level").asText());
        JsonNode again = retake(token, secondRetake);
        assertThat(again.required("changed").asBoolean(true)).isFalse();
        assertThat(plansOf(studentId))
                .hasSize(3);
    }

    @Test
    void deletingTheAccountRemovesTheGoalInTheStudentsOwnWords() throws Exception {
        String email = uniqueEmail("plan-delete");
        String token = api.registerStudent(email);
        Map<String, Object> goal = goal("TRAVEL", List.of("ORDER_FOOD"), "UNDER_30_MIN", List.of());
        goal.put("goalText", "Visiting my aunt in Ipoh next spring.");
        api.startPlan(token, goal, SKIPPED_CHECK);
        Long studentId = studentProfile(email).getId();
        // The test profile has no AI provider, so write what SparkBot and an "Other" reason would have stored.
        LearningPlan built = activePlan(email);
        built.setReasonText("Visiting family in Ipoh");
        built.setGoalTitle("Ipoh family visit");
        built.setGoalSummary("Prepare to chat and order food with your aunt in Ipoh.");
        built.setWorkOn("Food words for my aunt in Ipoh");
        built.setOutcomes("Order at my aunt's favourite stall");
        built.setMilestoneText("Ready for Ipoh");
        planRepository.save(built);
        List<LearningPlanStep> steps = stepRepository.findByPlanIdOrderByPositionAsc(built.getId());
        steps.forEach(step -> step.setReason("Useful when you visit your aunt."));
        stepRepository.saveAll(steps);

        mockMvc.perform(api.jsonPost("/api/v1/users/me/delete", token, Map.of("confirmEmail", email)))
                .andExpect(status().isOk());

        assertThat(plansOf(studentId))
                .singleElement()
                .satisfies(plan -> {
                    assertThat(plan.getGoalText()).isNull();
                    assertThat(plan.getReasonText()).isNull();
                    assertThat(plan.getGoalTitle()).isNull();
                    assertThat(plan.getGoalSummary()).isNull();
                    assertThat(plan.getWorkOn()).isNull();
                    assertThat(plan.getOutcomes()).isNull();
                    assertThat(plan.getMilestoneText()).isNull();
                    assertThat(plan.getReason().name()).isEqualTo("TRAVEL");
                });
        assertThat(steps).isNotEmpty();
        assertThat(stepRepository.findByPlanIdOrderByPositionAsc(built.getId()))
                .hasSameSizeAs(steps)
                .allSatisfy(step -> assertThat(step.getReason()).isNull());
    }

    @Test
    void retakingUpdatingOrPickingAClassNeedsAPlan() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-none"));
        mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of("goal", goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of()))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Build your learning plan first."));
        mockMvc.perform(api.jsonPost(PLAN + "/level-check", token, Map.of("answers", List.of())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Build your learning plan first."));
        mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, Map.of("classId", 1)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Build your learning plan first."));
    }

    @Test
    void classesComeFromTheCatalogueAndOnlyTheStudentReadsThePlan() throws Exception {
        String adminToken = api.adminToken();
        String classTitle = "Food and Conversation Club " + uniqueSuffix();
        String token = api.registerStudent(uniqueEmail("plan-classes"));
        Long joinedClass;
        try (TemporaryClass joined = temporaryPublishedClass(adminToken, classTitle)) {
            joinedClass = joined.id();
            api.join(token, joinedClass);
            String membership = "/api/v1/students/classes/catalogue/membership";
            Map<String, Object> goal = goal("EVERYDAY", List.of("ORDER_FOOD", "SHORT_CHATS"), "HOURS_1_TO_2", List.of());
            JsonNode draft = buildDraft(token, goal);
            assertThat(draft.path("steps").valueStream()
                    .filter(step -> "CLASS".equals(step.path("kind").asText()))
                    .map(step -> step.path("refId").asLong())).contains(joinedClass);
            mockMvc.perform(api.authGet(membership, token))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.plannedClassIds").isEmpty());

            JsonNode plan = api.data(mockMvc.perform(api.authPost(PLAN + "/confirm", token))
                    .andExpect(status().isOk()).andReturn());
            JsonNode confirmed = api.data(mockMvc.perform(api.authGet(membership, token))
                    .andExpect(status().isOk()).andReturn());
            assertThat(confirmed.path("plannedClassIds").valueStream().map(JsonNode::asLong)).contains(joinedClass);

            JsonNode classStep = stepFor(plan, joinedClass);
            assertThat(classStep.path("status").asText()).isEqualTo("IN_MY_CLASSES");
            assertThat(classStep.path("joined").asBoolean()).isTrue();
            // Its next lesson, as My classes shows it ("Next: Meeting Classmates").
            assertThat(classStep.path("nextLesson").path("kind").asText()).isEqualTo("LESSON");
            assertThat(classStep.path("nextLesson").path("title").asText()).isEqualTo(classTitle + " lesson");
            assertThat(classStep.path("goals").toString()).contains("SHORT_CHATS");
            JsonNode task = plan.path("thisWeek").valueStream()
                    .filter(item -> "CLASS_NEXT".equals(item.path("kind").asText())).findFirst().orElseThrow();
            assertThat(task.required("classId").asLong()).isEqualTo(joinedClass);
            assertThat(task.required("lessonId")).isEqualTo(classStep.requiredAt("/nextLesson/id"));

            mockMvc.perform(api.authGet(PLAN, adminToken))
                    .andExpect(status().isForbidden());
        }
        JsonNode afterArchive = plan(token);
        assertThat(afterArchive.path("thisWeek").findValuesAsText("kind")).doesNotContain("CLASS_NEXT");
        JsonNode archived = stepFor(afterArchive, joinedClass);
        assertThat(archived.path("status").asText()).isEqualTo("ARCHIVED");
        assertThat(archived.path("joined").asBoolean()).isTrue();
        assertThat(archived.hasNonNull("nextLesson")).isFalse();
    }

    @Test
    void theClassPickedFirstStaysWithThePlanAndHomeShowsIt() throws Exception {
        String adminToken = api.adminToken();
        String suffix = uniqueSuffix();
        String marketTitle = "Pick-first Market Mandarin " + suffix;
        String stationTitle = "Pick-first Culture Film Office Career " + suffix;
        try (TemporaryClass marketClass = temporaryPublishedClass(adminToken, marketTitle);
                TemporaryClass stationClass = temporaryPublishedClass(adminToken, stationTitle);
                TemporaryClass elsewhereClass = temporaryPublishedClass(adminToken, "Pick-first Elsewhere " + suffix)) {
            Long market = marketClass.id();
            Long station = stationClass.id();
            Long elsewhere = elsewhereClass.id();
            String email = uniqueEmail("plan-pick");
            String token = api.registerStudent(email);
            api.startTravelPlan(token);
            // The plan's optional classes are these two (other tests' classes are in the catalogue too).
            LearningPlan saved = activePlan(email);
            List<LearningPlanStep> steps = stepRepository.findByPlanIdOrderByPositionAsc(saved.getId());
            stepRepository.deleteAll(steps.stream().filter(step -> step.getStepKind() == PlanStepKind.CLASS).toList());
            int last = steps.stream().mapToInt(LearningPlanStep::getPosition).max().orElse(0);
            stepRepository.saveAll(List.of(classStep(saved, market, last + 1), classStep(saved, station, last + 2)));
            mockMvc.perform(api.authGet(PLAN + "/overview", token))
                    .andExpect(jsonPath("$.data.plan.optionalClass.title").value(marketTitle));

            // "Pick this first" is kept with the plan, and Home names the picked class (S3.19/S3.20).
            mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, Map.of("classId", station)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.pickedClassId").value(station));
            mockMvc.perform(api.authGet(PLAN, token))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.pickedClassId").value(station));
            mockMvc.perform(api.authGet(HOME, token))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.plan.optionalClass.classId").value(station))
                    .andExpect(jsonPath("$.data.plan.optionalClass.title").value(stationTitle));

            // Only a class of the plan can be picked; the pick stays as it was.
            mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, Map.of("classId", elsewhere)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Pick a class from your plan."));
            assertThat(activePlan(email).getPickedClassId()).isEqualTo(station);

            // Joining a class removes it from the choices, even for an older tab.
            api.join(token, market);
            mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, Map.of("classId", market)))
                    .andExpect(status().isBadRequest());
            assertThat(activePlan(email).getPickedClassId()).isEqualTo(station);
            mockMvc.perform(api.authPost("/api/v1/students/classes/" + market + "/leave", token)).andExpect(status().isOk());

            // No pick: the plan's own order again.
            mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, singletonMap("classId", null)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.pickedClassId").doesNotExist());
            mockMvc.perform(api.authGet(PLAN + "/overview", token))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.plan.optionalClass.title").value(marketTitle));

            // A rebuilt plan keeps the pick while the class is still in it, and drops it once the class leaves the plan.
            mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, Map.of("classId", station)))
                    .andExpect(status().isOk());
            mockMvc.perform(api.jsonPut(PLAN + "/goal", token,
                            Map.of("goal", goal("WORK", List.of("ENJOY_MEDIA", "TALK_ABOUT_WORK"), "MINUTES_30_TO_60", List.of()))))
                    .andExpect(status().isOk());
            LearningPlan kept = activePlan(email);
            assertThat(kept.getVersion()).isEqualTo(saved.getVersion() + 1);
            assertThat(stepRepository.findByPlanIdOrderByPositionAsc(kept.getId()))
                    .anyMatch(step -> step.getStepKind() == PlanStepKind.CLASS && station.equals(step.getRefId()));
            assertThat(kept.getPickedClassId()).isEqualTo(station);
            // The older tab cannot clear the chosen class on the replacement plan.
            mockMvc.perform(api.jsonPut(PLAN + "/class-pick", token, singletonMap("classId", null))
                            .param("basePlanId", saved.getId().toString()))
                    .andExpect(status().isConflict());
            assertThat(activePlan(email).getPickedClassId()).isEqualTo(station);

            mockMvc.perform(api.jsonPut(PLAN + "/goal", token,
                            Map.of("goal", goal("TRAVEL", List.of("ORDER_FOOD"), "MINUTES_30_TO_60", List.of()))))
                    .andExpect(status().isOk());
            LearningPlan dropped = activePlan(email);
            assertThat(dropped.getVersion()).isEqualTo(kept.getVersion() + 1);
            assertThat(stepRepository.findByPlanIdOrderByPositionAsc(dropped.getId()))
                    .noneMatch(step -> step.getStepKind() == PlanStepKind.CLASS && station.equals(step.getRefId()));
            assertThat(dropped.getPickedClassId()).isNull();
        }
    }

    @Test
    void aPlanPastItsEndKeepsASevenDayWeek() throws Exception {
        String email = uniqueEmail("plan-past-end");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        LearningPlan saved = activePlan(email);
        // Ten days past the last plan week: the current 7-day week began 3 days ago, not when the last plan week did.
        saved.setStartsOn(clock.today().minusDays(saved.getTotalWeeks() * 7L + 10));
        planRepository.save(saved);
        List<LearnLesson> lessons = learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getLessonKind() == LearnLessonKind.LESSON)
                .limit(2)
                .toList();
        StudentProfile student = studentProfile(email);
        LocalDateTime now = LocalDateTime.now();
        completionRepository.saveAll(List.of(
                completion(student, lessons.get(0), now.minusDays(10)),
                completion(student, lessons.get(1), now.minusDays(1))));

        JsonNode plan = plan(token);

        assertThat(plan.path("weeks").path("current").asInt()).isEqualTo(saved.getTotalWeeks());
        assertThat(plan.path("thisWeek").valueStream()
                .filter(task -> task.path("kind").asText().equals("LEARN_DONE"))
                .map(task -> task.path("title").asText()))
                .containsExactly(lessons.get(1).getTitle());
    }

    /** This week's done list holds the lessons and reviews the plan's progress counts, not an opened bonus chest. */
    @Test
    void thisWeeksDoneListLeavesOutAnOpenedBonusChest() throws Exception {
        String email = uniqueEmail("plan-week-chest");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        LearningPlan saved = activePlan(email);
        saved.setStartsOn(clock.today().minusDays(3));
        planRepository.save(saved);
        LearnLesson lesson = firstStopOfKind(LearnLessonKind.LESSON);
        LearnLesson chest = firstStopOfKind(LearnLessonKind.BONUS);
        StudentProfile student = studentProfile(email);
        LocalDateTime now = LocalDateTime.now();
        completionRepository.saveAll(List.of(
                completion(student, lesson, now.minusHours(2)),
                completion(student, chest, now.minusHours(1))));

        JsonNode plan = plan(token);

        assertThat(plan.path("thisWeek").valueStream()
                .filter(task -> task.path("kind").asText().equals("LEARN_DONE"))
                .map(task -> task.path("title").asText()))
                .containsExactly(lesson.getTitle());
    }

    @Test
    void noAvailableLessonsIsNotBehindAndRestoringAStepResumesTracking() throws Exception {
        String email = uniqueEmail("plan-no-lessons");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        LearningPlan saved = activePlan(email);
        saved.setStartsOn(clock.today().minusDays(3));
        planRepository.save(saved);
        // Model references missing from the live catalogue without changing shared published units.
        List<LearningPlanStep> units = stepRepository.findByPlanIdOrderByPositionAsc(saved.getId()).stream()
                .filter(step -> step.getStepKind() == PlanStepKind.LEARN_UNIT).toList();
        Long first = units.getFirst().getRefId();
        units.forEach(step -> step.setRefId(900000L + step.getPosition()));
        stepRepository.saveAll(units);

        JsonNode unavailable = plan(token);
        assertThat(learnSteps(unavailable).map(step -> step.path("status").asText())).containsOnly("UNAVAILABLE");
        assertThat(unavailable.path("progress").path("status").asText()).isEqualTo("NO_LESSONS");
        assertThat(unavailable.path("progress").path("daysBehind").asInt()).isZero();
        assertThat(home(token).path("plan").path("status").asText()).isEqualTo("NO_LESSONS");

        units.getFirst().setRefId(first);
        stepRepository.save(units.getFirst());
        assertThat(plan(token).path("progress").path("status").asText()).isEqualTo("BEHIND");
    }

    @Test
    void anExpiredOneWeekPlanDoesNotSayItStartsToday() throws Exception {
        String email = uniqueEmail("plan-one-week");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        LearningPlan saved = activePlan(email);
        saved.setTotalWeeks(1);
        saved.setContentWeeks(1);
        saved.setStartsOn(clock.today().minusDays(10));
        planRepository.save(saved);

        JsonNode plan = plan(token);

        assertThat(plan.path("weeks").path("current").asInt()).isEqualTo(1);
        assertThat(plan.path("progress").path("status").asText()).isEqualTo("BEHIND");
    }

    /**
     * Every lesson of Level 1 done: its units are done and the level checkpoint, the gate to Level 2, is the path's next
     * step. A plan whose units are all done is complete, and this week's to-dos still lead to the checkpoint (Home says
     * it is past the plan). A plan built now starts behind the checkpoint: its first step offers the checkpoint, and so
     * do this week's to-dos and Home, shown with its level.
     */
    @Test
    void anOpenCheckpointIsThePlansNextStepOnceEveryLessonOfTheLevelIsDone() throws Exception {
        String email = uniqueEmail("plan-checkpoint");
        String token = api.registerStudent(email);
        Map<String, Object> goal = goal("TRAVEL", List.of("ORDER_FOOD"), "HOURS_1_TO_2", List.of());
        // Units of Level 1 only: ordering food matches Unit 3.
        assertThat(learnUnitNumbers(api.startPlan(token, goal, SKIPPED_CHECK))).isNotEmpty().allSatisfy(unit ->
                assertThat(unit).isLessThanOrEqualTo(4));
        JsonNode levelOne = learnPath(token).path("levels").get(0);
        long checkpointId = levelOne.path("checkpoint").path("id").asLong();
        List<Long> lessonIds = levelOne.path("units").valueStream().flatMap(unit -> unit.path("lessons").valueStream())
                .map(stop -> stop.path("id").asLong()).toList();
        finishLessons(email, lessonIds, LocalDateTime.now().minusDays(1));
        JsonNode done = learnPath(token).path("levels").get(0);
        assertThat(done.path("units").valueStream().map(unit -> unit.path("state").asText())).containsOnly("DONE");
        assertThat(done.path("checkpoint").path("state").asText()).isEqualTo("AVAILABLE");

        JsonNode plan = plan(token);
        assertThat(learnSteps(plan).map(step -> step.path("status").asText())).containsOnly("DONE");
        assertThat(plan.path("progress").path("status").asText()).isEqualTo("COMPLETE");
        assertThat(learnNextTasks(plan)).containsExactly(checkpointId);
        // The checkpoint is still between the learner and the level.
        assertThat(plan.path("level").path("target").asText()).isEqualTo("BEGINNER_1");
        assertThat(plan.path("level").required("targetReached").asBoolean(true)).isFalse();
        JsonNode home = home(token).path("next");
        assertThat(home.path("kind").asText()).isEqualTo("CHECKPOINT");
        assertThat(home.path("lessonId").asLong()).isEqualTo(checkpointId);
        assertThat(home.required("inPlan").asBoolean(true)).isFalse();
        // Shown with its level: Level 1's four units, all done.
        assertThat(home.path("level").asInt()).isEqualTo(1);
        assertThat(home.path("stops").valueStream().map(stop -> stop.path("position").asInt())).containsExactly(1, 2, 3, 4);
        assertThat(home.path("stops").valueStream().map(stop -> stop.path("state").asText())).containsOnly("DONE");

        JsonNode rebuilt = api.data(mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of("goal", goal)))
                .andExpect(status().isOk()).andReturn());
        JsonNode current = learnSteps(rebuilt).findFirst().orElseThrow();
        assertThat(current.path("unitNumber").asInt()).isEqualTo(5);
        assertThat(current.path("status").asText()).isEqualTo("NEXT");
        assertThat(current.path("nextLesson").path("id").asLong()).isEqualTo(checkpointId);
        assertThat(current.path("nextLesson").path("kind").asText()).isEqualTo("CHECKPOINT");
        assertThat(learnNextTasks(rebuilt)).containsExactly(checkpointId);
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.next.kind").value("CHECKPOINT"))
                .andExpect(jsonPath("$.data.next.lessonId").value(checkpointId))
                .andExpect(jsonPath("$.data.next.inPlan").value(true));
    }

    @Test
    void aRestoredPrerequisiteOpensFromThePlanEvenIfItWasAbsentAtSetup() throws Exception {
        String token = api.registerStudent(uniqueEmail("restored-unit"));
        JsonNode first = learnPath(token).path("levels").get(0).path("units").get(0);
        long id = first.required("id").asLong();
        long lessonId = first.path("lessons").get(0).required("id").asLong();
        String update = "update learn_units set publish_status = ? where id = ?";
        jdbc.update(update, "DRAFT", id);
        try {
            assertThat(learnUnitNumbers(api.startTravelPlan(token))).doesNotContain(1);
        } finally {
            jdbc.update(update, "PUBLISHED", id);
        }
        JsonNode restored = plan(token);
        JsonNode current = learnSteps(restored).findFirst().orElseThrow();
        assertThat(current.path("nextLesson").required("id").asLong()).isEqualTo(lessonId);
        assertThat(learnNextTasks(restored)).containsExactly(lessonId);
        assertThat(home(token).path("next").path("lessonId").asLong()).isEqualTo(lessonId);
        // It leads to the plan's units, as the plan page shows it, but only a rebuilt plan counts its lessons.
        assertThat(home(token).path("next").path("inPlan").asBoolean()).isTrue();
        assertThat(restored.path("progress").path("lessonsAdded").asBoolean()).isTrue();
        JsonNode rebuilt = updateGoal(token, goal("TRAVEL", List.of(), "HOURS_1_TO_2", List.of()), 200);
        assertThat(learnUnitNumbers(rebuilt)).startsWith(1);
        assertThat(rebuilt.path("progress").path("lessonsAdded").asBoolean(true)).isFalse();
    }

    /** A unit is done when its required stops are; its bonus chest is optional, so the plan can be complete without it. */
    @Test
    void aPlanWhoseUnitsAreAllDoneIsCompleteWithItsBonusChestsUnopened() throws Exception {
        String email = uniqueEmail("plan-complete");
        String token = api.registerStudent(email);
        JsonNode built = api.startTravelPlan(token);
        List<JsonNode> stops = stopsInPlanUnits(token, built);
        // The plan's units have bonus chests, and they stay closed.
        assertThat(stops).anyMatch(stop -> stop.path("kind").asText().equals("BONUS"));
        List<Long> lessonIds = stops.stream()
                .filter(stop -> !stop.path("kind").asText().equals("BONUS"))
                .map(stop -> stop.path("id").asLong()).toList();
        finishLessons(email, lessonIds, LocalDateTime.now().minusHours(1));

        LearningPlan saved = activePlan(email);
        saved.setStartsOn(clock.today().minusDays(3));
        planRepository.save(saved);
        JsonNode plan = plan(token);

        assertThat(learnSteps(plan).map(step -> step.path("status").asText())).containsOnly("DONE");
        assertThat(plan.path("progress").required("daysBehind").asInt()).isZero();
        assertThat(plan.path("progress").path("percent").asInt()).isEqualTo(100);
        assertThat(plan.path("progress").path("status").asText()).isEqualTo("COMPLETE");
        mockMvc.perform(api.authGet(PLAN + "/overview", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.plan.percent").value(100))
                .andExpect(jsonPath("$.data.plan.status").value("COMPLETE"));
    }

    /** Class lessons give no XP: once only those are left, days without the XP goal are not days the learner missed. */
    @Test
    void aPlanWithOnlyClassLessonsLeftIsNotBehindForMissedDailyGoals() throws Exception {
        String email = uniqueEmail("plan-class-only");
        String token = api.registerStudent(email);
        try (TemporaryClass taken = temporaryPublishedClass(api.adminToken(), "Travel stories " + uniqueSuffix())) {
            api.join(token, taken.id());
            JsonNode built = api.startTravelPlan(token);
            assertThat(built.path("steps")).anyMatch(step -> isClass(step, taken.id()));
            LearningPlan saved = activePlan(email);
            saved.setStartsOn(clock.today().minusDays(3));
            planRepository.save(saved);
            assertThat(plan(token).path("progress").path("daysBehind").asInt()).isEqualTo(3);

            finishLessons(email, requiredLessonIds(token, built), LocalDateTime.now().minusHours(1));
            JsonNode progress = plan(token).path("progress");
            assertThat(progress.path("percent").asInt()).isLessThan(100);
            assertThat(progress.required("daysBehind").asInt()).isZero();
            assertThat(progress.path("status").asText()).isEqualTo("CLASSES_LEFT");

            // Past the plan's date and weeks there is still nothing the learner missed.
            LearningPlan past = activePlan(email);
            past.setStartsOn(clock.today().minusDays(60));
            past.setDeadline(clock.today().minusDays(1));
            planRepository.save(past);
            assertThat(home(token).path("plan").path("status").asText()).isEqualTo("CLASSES_LEFT");
        }
    }

    /**
     * A retake that changes the level rebuilds the plan from the stored goal; once its date is not after today, the
     * new version has no deadline (as "No deadline"), so no milestone dated in the past, on every page.
     */
    @Test
    void aRetakeRebuildsAPlanWhoseGoalDateHasPassedWithoutADeadline() throws Exception {
        String email = uniqueEmail("plan-date-passed");
        String token = api.registerStudent(email);
        Map<String, Object> goal = goal("TRAVEL", List.of("ORDER_FOOD", "ASK_DIRECTIONS"), "UNDER_30_MIN", List.of());
        goal.put("deadline", clock.today().plusDays(10).toString());
        JsonNode built = api.startPlan(token, goal, SKIPPED_CHECK);
        assertThat(built.path("milestone").isObject()).isTrue();
        LearningPlan saved = activePlan(email);
        saved.setDeadline(clock.today());
        planRepository.save(saved);

        FinishedCheck check = finishCheck(token, "NEW_TO_MANDARIN");
        JsonNode retake = retake(token, check);
        assertThat(retake.path("changed").asBoolean()).isTrue();

        LearningPlan rebuilt = activePlan(email);
        assertThat(rebuilt.getVersion()).isEqualTo(2);
        assertThat(rebuilt.getDeadline()).isNull();
        assertThat(rebuilt.getMilestoneWeek()).isNull();
        assertThat(rebuilt.getTotalWeeks()).isEqualTo(rebuilt.getContentWeeks() + 1);
        JsonNode plan = plan(token);
        assertThat(plan.path("goal").path("deadline").isNull()).isTrue();
        assertThat(plan.path("milestone").isNull()).isTrue();
        assertThat(overview(token).path("plan").path("deadline").isNull()).isTrue();
        assertThat(home(token).path("plan").path("deadline").isNull()).isTrue();
    }

    /**
     * The road map's "N lessons done so far" counts lessons and unit reviews, as the Learn rail and the badges count
     * them: an opened bonus chest and a passed checkpoint are no lessons.
     */
    @Test
    void thePlansLessonsDoneSoFarCountOnlyLessonsAndReviews() throws Exception {
        String email = uniqueEmail("plan-kept");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        List<LearnLesson> path = learnLessonRepository.findPathInOrder();
        LocalDateTime completedAt = LocalDateTime.now().minusHours(1);
        StudentProfile student = studentProfile(email);
        List<LearnLessonCompletion> completions = new ArrayList<>();
        for (LearnLessonKind kind : LearnLessonKind.values()) {
            LearnLesson lesson = path.stream().filter(candidate -> candidate.getLessonKind() == kind)
                    .findFirst().orElseThrow();
            completions.add(completion(student, lesson, completedAt));
        }
        completionRepository.saveAll(completions);

        assertThat(plan(token).path("kept").path("lessons").asInt()).isEqualTo(2);
        assertThat(learnPath(token).path("completedLessons").asInt()).isEqualTo(2);

        // A set counts once Practice shows it as done: not while a flashcard is still being learned.
        var cards = practiceSet(PracticeType.FLASHCARDS, "Campus Words");
        String finish = "/api/v1/students/practice/flashcards/sets/" + cards.getId() + "/complete";
        for (String rating : List.of("STILL_LEARNING", "GOT_IT")) {
            var answers = practiceCatalog.content(cards).items().stream()
                    .map(card -> Map.of("itemKey", card.key(), "answer", rating)).toList();
            mockMvc.perform(api.jsonPost(finish, token, Map.of("answers", answers))).andExpect(status().isOk());
            assertThat(plan(token).path("kept").path("practiceSets").asInt()).isEqualTo("GOT_IT".equals(rating) ? 1 : 0);
        }
    }

    /**
     * The setup options and the plan say the platform's day, the one a goal date is checked against, so the pages count
     * their dates from it rather than from the browser's.
     */
    @Test
    void theOptionsAndThePlanSayThePlatformsDay() throws Exception {
        String token = api.registerStudent(uniqueEmail("plan-today"));
        mockMvc.perform(api.authGet(PLAN + "/options", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.today").value(clock.today().toString()));
        JsonNode plan = api.startTravelPlan(token);
        assertThat(plan.path("today").asText()).isEqualTo(clock.today().toString());

        // The day itself has passed for a goal; the day after it is the earliest one.
        Map<String, Object> today = goal("TRAVEL", List.of(), "UNDER_30_MIN", List.of());
        today.put("deadline", clock.today().toString());
        mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of("goal", today, "language", "en")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Pick a date in the future, within 2 years."));
        Map<String, Object> tomorrow = new HashMap<>(today);
        tomorrow.put("deadline", clock.today().plusDays(1).toString());
        mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of("goal", tomorrow, "language", "en")))
                .andExpect(status().isOk());
    }

    /** Home's next lesson says whether its unit is one of the plan's: past the plan's last unit, it is on the path. */
    @Test
    void homeSaysWhenTheNextLessonIsPastThePlansUnits() throws Exception {
        String email = uniqueEmail("plan-past-units");
        String token = api.registerStudent(email);
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.next.inPlan").value(false));
        JsonNode built = api.startTravelPlan(token);
        mockMvc.perform(api.authGet(HOME, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.next.unitNumber").value(1))
                .andExpect(jsonPath("$.data.next.inPlan").value(true));

        List<Long> lessonIds = stopsInPlanUnits(token, built).stream()
                .map(stop -> stop.path("id").asLong()).toList();
        finishLessons(email, lessonIds, LocalDateTime.now().minusHours(1));

        JsonNode home = home(token);
        JsonNode next = home.path("next");
        assertThat(next.path("unitNumber").asInt()).isGreaterThan(learnUnitNumbers(built).getLast());
        assertThat(next.required("inPlan").asBoolean(true)).isFalse();
        assertThat(home.path("plan").isObject()).isTrue();
    }

    // Helpers

    /** "Build my plan" with the level check skipped: the draft the setup shows, not started yet. */
    private JsonNode buildDraft(String token, Map<String, Object> goal) throws Exception {
        return api.data(mockMvc.perform(api.jsonPost(PLAN, token, Map.of("goal", goal, "levelCheck", SKIPPED_CHECK)))
                .andExpect(status().isOk())
                .andReturn());
    }

    private JsonNode confirmDraft(String token, long id) throws Exception {
        return api.data(mockMvc.perform(api.authPost(PLAN + "/confirm", token).param("basePlanId", Long.toString(id)))
                .andExpect(status().isOk()).andReturn());
    }

    private JsonNode plan(String token) throws Exception {
        return getOk(PLAN, token);
    }

    private JsonNode overview(String token) throws Exception {
        return getOk(PLAN + "/overview", token);
    }

    private JsonNode home(String token) throws Exception {
        return getOk(HOME, token);
    }

    private JsonNode learnPath(String token) throws Exception {
        return getOk("/api/v1/students/learn/path", token);
    }

    private JsonNode getOk(String path, String token) throws Exception {
        return api.data(mockMvc.perform(api.authGet(path, token))
                .andExpect(status().isOk())
                .andReturn());
    }

    private JsonNode retake(String token, FinishedCheck check) throws Exception {
        return retake(token, Map.of("answers", check.answers(), "runToken", check.runToken()));
    }

    private JsonNode retake(String token, Map<String, Object> body) throws Exception {
        return api.data(mockMvc.perform(api.jsonPost(PLAN + "/level-check", token, body))
                .andExpect(status().isOk())
                .andReturn());
    }

    private List<Long> requiredLessonIds(String token, JsonNode plan) throws Exception {
        return stopsInPlanUnits(token, plan).stream()
                .filter(stop -> !"BONUS".equals(stop.required("kind").asText()))
                .map(stop -> stop.required("id").asLong()).toList();
    }

    private List<JsonNode> stopsInPlanUnits(String token, JsonNode builtPlan) throws Exception {
        List<Long> planUnits = learnSteps(builtPlan).map(step -> step.path("refId").asLong()).toList();
        List<JsonNode> units = learnPath(token).path("levels").valueStream()
                .flatMap(level -> level.path("units").valueStream())
                .filter(unit -> planUnits.contains(unit.path("id").asLong()))
                .toList();
        assertThat(units).hasSameSizeAs(planUnits);
        return units.stream().flatMap(unit -> unit.path("lessons").valueStream()).toList();
    }

    private static LearningPlanStep classStep(LearningPlan plan, Long classId, int position) {
        LearningPlanStep step = new LearningPlanStep();
        step.setPlan(plan);
        step.setPosition(position);
        step.setStepKind(PlanStepKind.CLASS);
        step.setRefId(classId);
        step.setTitle("Class " + classId);
        step.setGoalPicks("ORDER_FOOD");
        step.setWeekFrom(2);
        step.setWeekTo(3);
        return step;
    }

    private LearnLesson firstStopOfKind(LearnLessonKind kind) {
        return learnLessonRepository.findPathInOrder().stream()
                .filter(stop -> stop.getLessonKind() == kind)
                .findFirst()
                .orElseThrow();
    }

    private static List<Long> learnNextTasks(JsonNode plan) {
        return plan.path("thisWeek").valueStream()
                .filter(task -> task.path("kind").asText().equals("LEARN_NEXT"))
                .map(task -> task.path("lessonId").asLong())
                .toList();
    }

    private LearningPlan activePlan(String email) {
        return planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(studentProfile(email).getId()).orElseThrow();
    }

    private List<LearningPlan> plansOf(Long studentId) {
        return entityManager.createQuery("select p from LearningPlan p where p.student.id = :student", LearningPlan.class)
                .setParameter("student", studentId).getResultList();
    }

    private void finishLessons(String email, List<Long> lessonIds, LocalDateTime when) {
        StudentProfile student = studentProfile(email);
        List<LearnLesson> lessons = learnLessonRepository.findAllById(lessonIds);
        assertThat(lessons).extracting(LearnLesson::getId).containsExactlyInAnyOrderElementsOf(lessonIds);
        completionRepository.saveAll(lessons.stream().map(lesson -> completion(student, lesson, when)).toList());
    }

    private record TemporaryClass(Long id, AutoCloseable archive) implements AutoCloseable {
        @Override
        public void close() throws Exception {
            archive.close();
        }
    }

    private TemporaryClass temporaryPublishedClass(String adminToken, String title) throws Exception {
        Long id = api.publishedClass(adminToken, title).classId();
        return new TemporaryClass(id, () -> mockMvc
                .perform(api.authPost("/api/v1/admin/classes/" + id + "/archive", adminToken))
                .andExpect(status().isOk()));
    }

    private static Map<String, Object> goal(String reason, List<String> goals, String pace, List<String> focus) {
        Map<String, Object> goal = new HashMap<>();
        goal.put("reason", reason);
        goal.put("goals", goals);
        goal.put("pace", pace);
        goal.put("focus", focus);
        return goal;
    }

    private record FinishedCheck(List<Map<String, Object>> answers, String runToken) {
    }

    /** Answers the adaptive check to the end, every answer right. */
    private FinishedCheck finishCheck(String token, String startLevel) throws Exception {
        return finishCheck(token, startLevel, false);
    }

    /** Answers the adaptive check to the end, optionally alternating "don't know" and right answers. */
    private FinishedCheck finishCheck(String token, String startLevel, boolean alternateUnknown) throws Exception {
        List<Map<String, Object>> answers = new ArrayList<>();
        JsonNode step = api.levelCheckNext(token, startLevel, answers, null);
        while (!step.required("done").asBoolean()) {
            assertThat(answers.size()).isLessThan(8);
            long questionId = step.path("next").path("id").asLong();
            Long option = alternateUnknown && answers.size() % 2 == 0 ? null : rightLevelCheckOption(questionId);
            answers.add(levelCheckAnswer(questionId, option));
            step = api.levelCheckNext(token, startLevel, answers, step.path("runToken").asText());
        }
        return new FinishedCheck(answers, step.path("runToken").asText());
    }

    private static Stream<JsonNode> learnSteps(JsonNode plan) {
        return plan.path("steps").valueStream().filter(step -> step.path("kind").asText().equals("LEARN_UNIT"));
    }

    private static List<Integer> learnUnitNumbers(JsonNode plan) {
        return learnSteps(plan).map(step -> step.path("unitNumber").asInt()).toList();
    }
}
