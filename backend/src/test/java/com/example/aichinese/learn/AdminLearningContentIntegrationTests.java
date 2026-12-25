package com.example.aichinese.learn;

import static com.example.aichinese.support.ConcurrentTransactions.readCommitted;
import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.greaterThanOrEqualTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.learn.PracticeSetRequest;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.LevelCheckOption;
import com.example.aichinese.entity.PointsTransaction;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.LearnUnitRepository;
import com.example.aichinese.repository.PointsTransactionRepository;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.service.learn.LearningPathAdminService;
import com.example.aichinese.service.learn.PracticeLibraryService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.fasterxml.jackson.databind.JsonNode;

/** The admin Learning path (units, level check bank) and the admin Practice library. */
class AdminLearningContentIntegrationTests extends ApiIntegrationTest {

    private static final String PATH = "/api/v1/admin/learning-path";
    private static final String LIBRARY = "/api/v1/admin/practice-sets";
    private static final String BANK = PATH + "/level-check-questions";
    private static final String LISTENING = LIBRARY + "/listening";

    @Autowired
    private LearnUnitRepository unitRepository;

    @Autowired
    private LearnLessonCompletionRepository completionRepository;

    @Autowired
    private PointsTransactionRepository pointsTransactionRepository;

    @Autowired
    private LearnClock clock;

    @Autowired
    private PracticeLibraryService library;

    @Autowired
    private LearningPathAdminService learningPath;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Test
    void adminsSeeEveryUnitAndPublishingChangesWhatStudentsSee() throws Exception {
        String admin = api.adminToken();
        mockMvc.perform(api.authGet(PATH, admin))
                .andExpect(status().isOk())
                // Lessons and reviews only, as on the student path: a bonus chest or a checkpoint is not a lesson.
                .andExpect(jsonPath("$.data.unitCount").value(12))
                .andExpect(jsonPath("$.data.levels[2].units[*].lessonCount").value(contains(4, 4)))
                .andExpect(jsonPath("$.data.levels[3].units[*].lessonCount").value(contains(4, 4)))
                .andExpect(jsonPath("$.data.levels[0].units[*].lessonCount").value(contains(7, 5, 7, 6)))
                .andExpect(jsonPath("$.data.levels[1].units[*].lessonCount").value(contains(5, 5, 5, 5)))
                // The row says how many chests a unit has beside its lessons (units 4 and 7 have none), so the page can
                // show "7 lessons + bonus chest".
                .andExpect(jsonPath("$.data.levels[0].units[*].bonusCount").value(contains(1, 1, 1, 0)))
                .andExpect(jsonPath("$.data.levels[1].units[*].bonusCount").value(contains(1, 1, 0, 1)))
                .andExpect(jsonPath("$.data.levels[1].units[1].status").value("PUBLISHED"))
                .andExpect(jsonPath("$.data.levels[1].units[2].status").value("DRAFT"))
                .andExpect(jsonPath("$.data.levels[1].units[3].status").value("DRAFT"));

        List<LearnUnit> units = unitRepository.findAllByOrderByPositionAsc();
        LearnUnit unitThree = units.get(2);
        String unitThreePath = PATH + "/units/" + unitThree.getId();
        mockMvc.perform(api.authGet(unitThreePath, admin))
                .andExpect(jsonPath("$.data.unit.title").value("First sentences"))
                .andExpect(jsonPath("$.data.unit.lessonCount").value(7))
                .andExpect(jsonPath("$.data.unit.bonusCount").value(1))
                .andExpect(jsonPath("$.data.lessons.length()").value(8))
                .andExpect(jsonPath("$.data.lessons[?(@.kind == 'BONUS')]").value(hasSize(1)));

        LearnUnit unitFour = units.get(3);
        mockMvc.perform(api.authGet(PATH + "/units/" + unitFour.getId(), admin))
                .andExpect(jsonPath("$.data.unit.lessonCount").value(6))
                .andExpect(jsonPath("$.data.unit.bonusCount").value(0));
        // Learners are told about a minute a question, so the drawer says the same of the checkpoint's 10.
        mockMvc.perform(api.authGet(PATH + "/units/" + units.get(9).getId(), admin))
                .andExpect(jsonPath("$.data.lessons[?(@.kind == 'CHECKPOINT')].minutes").value(contains(10)));

        String student = api.registerStudent(uniqueEmail("admin-path-student"));
        try {
            String requestId = mockMvc.perform(api.authPost(unitThreePath + "/unpublish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.unit.status").value("DRAFT"))
                    .andReturn().getResponse().getHeader("X-Request-Id");
            mockMvc.perform(api.authPost(unitThreePath + "/unpublish", admin))
                    .andExpect(status().isBadRequest());
            mockMvc.perform(api.authPost(unitThreePath + "/publish", admin)
                            .param("expectedUpdatedAt", "2000-01-01T00:00:00Z"))
                    .andExpect(status().isConflict());
            JsonNode path = api.data(mockMvc.perform(api.authGet("/api/v1/students/learn/path", student))
                    .andExpect(status().isOk())
                    .andReturn());
            assertThat(path.findValuesAsText("title")).contains("Pinyin and tones").doesNotContain("First sentences");
            assertThat(auditForRequest(requestId, "LEARN_UNIT_UNPUBLISH")).hasValueSatisfying(entry -> {
                assertThat(entry.getTargetType()).isEqualTo("LEARN_UNIT");
                assertThat(entry.getTargetId()).isEqualTo(unitThree.getId());
            });
        } finally {
            mockMvc.perform(api.authPost(unitThreePath + "/publish", admin)).andExpect(status().isOk());
        }
    }

    /**
     * A new unit comes before the next lesson of whoever is further on, and gives those who had finished the path
     * something to do. To everybody else it comes in turn, and below the level a learner started at it is optional.
     */
    @Test
    void aNewUnitIsAnnouncedToTheLearnersWhoDoItNext() throws Exception {
        String admin = api.adminToken();
        List<LearnUnit> units = unitRepository.findAllByOrderByPositionAsc();
        Map<String, String> learners = new HashMap<>();
        // Before withdrawal: a higher placement can leave the lower level's checkpoint unfinished.
        learners.put("finished unit 4", learnerWhoFinished(stop -> number(stop) == 6
                || number(stop) == 4 && stop.getLessonKind().countsAsLesson()));
        learners.put("unit 4 review left", learnerWhoFinished(stop -> number(stop) == 6
                || number(stop) == 4 && stop.getLessonKind() == LearnLessonKind.LESSON));
        jdbc.update("update learn_units set publish_status = 'DRAFT' where position in (4, 7, 12)");
        try {
            learners.put("before unit 7", learnerWhoFinished(stop -> number(stop) < 7));
            learners.put("in unit 9", learnerWhoFinished(stop -> number(stop) == 9));
            learners.put("in unit 9, started at HSK 3", learnerWhoFinished(stop -> number(stop) == 9));
            // The checkpoint of HSK 1 is stored with unit 4 and comes after it.
            learners.put("at the checkpoint", learnerWhoFinished(stop -> number(stop) < 4));
            learners.put("past the checkpoint", learnerWhoFinished(stop -> number(stop) < 4
                    || number(stop) == 4 && stop.getLessonKind() == LearnLessonKind.CHECKPOINT));
            learners.put("done but for unit 12", learnerWhoFinished(stop -> number(stop) < 12));
            learners.put("one review short of that", learnerWhoFinished(stop -> number(stop) < 11
                    || number(stop) == 11 && stop.getLessonKind() != LearnLessonKind.REVIEW));
            String startedHigher = learners.get("in unit 9, started at HSK 3");
            api.startTravelPlan(api.login(startedHigher, USER_PASSWORD));
            assertThat(jdbc.update("update learning_plans set path_start_level = 3 where student_id = ?",
                    studentProfile(startedHigher).getId())).isOne();

            publishFirst(admin, units.get(11));
            assertThat(toldAbout(units.get(11), learners)).containsExactly("done but for unit 12");
            publishFirst(admin, units.get(3));
            assertThat(toldAbout(units.get(3), learners)).containsExactlyInAnyOrder("before unit 7", "in unit 9",
                    "past the checkpoint", "unit 4 review left", "done but for unit 12", "one review short of that");
            publishFirst(admin, units.get(6));
            assertThat(toldAbout(units.get(6), learners)).containsExactlyInAnyOrder("in unit 9", "done but for unit 12",
                    "one review short of that");
        } finally {
            restoreUnits();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = { "withdraw", "republish", "complete" })
    void aDelayedUnitAnnouncementSkipsFinishedUnitsAndNeverRepeatsNews(String change) throws Exception {
        var admin = principalFor(ADMIN_EMAIL);
        Long unitId = unitRepository.findAllByOrderByPositionAsc().get(6).getId();
        String learner = learnerWhoFinished(stop -> number(stop) == 9);
        try {
            withPausedOperation(
                    pause -> withAfterMethod(completionRepository, "findLearnerIdsPastUnitAfter", pause,
                            () -> learningPath.setUnitStatus(admin, unitId, PublishStatus.PUBLISHED, null)),
                    () -> {
                        if ("complete".equals(change)) {
                            finishStops(learner, stop -> number(stop) == 7);
                            return;
                        }
                        learningPath.setUnitStatus(admin, unitId, PublishStatus.DRAFT, null);
                        if ("republish".equals(change)) {
                            learningPath.setUnitStatus(admin, unitId, PublishStatus.PUBLISHED, null);
                            markNewsRead(learner);
                        }
                    });
            if ("republish".equals(change)) {
                assertThat(notificationsOf(learner)).singleElement().satisfies(n -> assertThat(n.getReadAt()).isNotNull());
            } else {
                assertThat(notificationsOf(learner)).isEmpty();
            }
        } finally {
            restoreUnits();
        }
    }

    private void markNewsRead(String email) {
        assertThat(jdbc.update("update notifications set notification_status = 'READ', read_at = now(6) where user_id = ?",
                user(email).getId())).isOne();
    }

    /** The unread notice comes and goes with the unit. Whoever has read of it or finished it is not told again. */
    @Test
    void aUnitIsAnnouncedToTheLearnersItHoldsUpWhileItIsPublished() throws Exception {
        String admin = api.adminToken();
        LearnUnit unit = unitRepository.findAllByOrderByPositionAsc().get(6);
        String unitPath = PATH + "/units/" + unit.getId();
        String learner = learnerWhoFinished(stop -> number(stop) == 9);
        try {
            publishFirst(admin, unit);
            assertThat(notificationsOf(learner)).singleElement().satisfies(notice -> {
                assertThat(notice.getTitle()).isEqualTo("New in Learn");
                assertThat(notice.getMessage()).isEqualTo(
                        "Unit 7 “Actions and experience” was added to your path. Finish it before you go on.");
                assertThat(notice.getTargetPath()).isEqualTo("/student/learn");
            });
            mockMvc.perform(api.authPost(unitPath + "/unpublish", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(learner)).isEmpty();
            mockMvc.perform(api.authPost(unitPath + "/publish", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(learner)).hasSize(1);

            jdbc.update("update notifications set notification_status = 'READ', read_at = now(6) where target_type = 'LEARN_UNIT'");
            String finished = learnerWhoFinished(stop -> number(stop) == 7 || number(stop) == 9);
            String late = learnerWhoFinished(stop -> number(stop) == 9);
            for (String change : List.of("/unpublish", "/publish")) {
                mockMvc.perform(api.authPost(unitPath + change, admin)).andExpect(status().isOk());
            }
            assertThat(notificationsOf(learner)).hasSize(1);
            assertThat(notificationsOf(finished)).isEmpty();
            assertThat(notificationsOf(late)).hasSize(1);
        } finally {
            restoreUnits();
        }
    }

    private static int number(LearnLesson stop) {
        return stop.getUnit().getPosition();
    }

    /** A learner who finished these stops of the path, apart from the optional bonus chests. */
    private String learnerWhoFinished(Predicate<LearnLesson> finished) throws Exception {
        String email = uniqueEmail("unit-news");
        api.registerStudentAccount(email);
        finishStops(email, finished);
        return email;
    }

    private void finishStops(String email, Predicate<LearnLesson> finished) {
        StudentProfile student = studentProfile(email);
        completionRepository.saveAll(learnLessonRepository.findPathInOrder().stream()
                .filter(stop -> stop.getLessonKind() == LearnLessonKind.CHECKPOINT
                        || stop.getLessonKind() != LearnLessonKind.BONUS
                        && stop.getUnit().getPublishStatus() == PublishStatus.PUBLISHED)
                .filter(finished)
                .map(stop -> completion(student, stop, LocalDateTime.now())).toList());
    }

    /** Publishes a unit that is a draft from the seed: the log knows nothing about it. */
    private void publishFirst(String admin, LearnUnit unit) throws Exception {
        jdbc.update("delete from audit_logs where target_type = 'LEARN_UNIT' and target_id = ?", unit.getId());
        jdbc.update("update learn_units set publish_status = 'DRAFT' where id = ?", unit.getId());
        mockMvc.perform(api.authPost(PATH + "/units/" + unit.getId() + "/publish", admin)).andExpect(status().isOk());
    }

    private List<String> toldAbout(LearnUnit unit, Map<String, String> learners) {
        return learners.keySet().stream().filter(label -> notificationsOf(learners.get(label)).stream()
                .anyMatch(notice -> "LEARN_UNIT".equals(notice.getTargetType()) && unit.getId().equals(notice.getTargetId())))
                .toList();
    }

    /** As the seed leaves them: every unit is published but 7 and 8. */
    private void restoreUnits() {
        jdbc.update("update learn_units set publish_status = if(position in (7, 8), 'DRAFT', 'PUBLISHED')");
        jdbc.update("delete from notifications where target_type = 'LEARN_UNIT'");
        jdbc.update("delete from audit_logs where target_type = 'LEARN_UNIT'");
    }

    @Test
    void homeAndTheLearningPathAgreeWhenNoUnitIsPublished() throws Exception {
        String admin = api.adminToken();
        String student = api.registerStudent(uniqueEmail("empty-catalogue"));
        var published = unitRepository.findAllByOrderByPositionAsc().stream()
                .filter(unit -> unit.getPublishStatus() == PublishStatus.PUBLISHED).toList();
        try {
            for (LearnUnit unit : published) {
                mockMvc.perform(api.authPost(PATH + "/units/" + unit.getId() + "/unpublish", admin)).andExpect(status().isOk());
            }
            mockMvc.perform(api.authGet("/api/v1/students/home", student)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.firstTime").value(true))
                    .andExpect(jsonPath("$.data.hasPublishedLessons").value(false))
                    .andExpect(jsonPath("$.data.next").doesNotExist());
            mockMvc.perform(api.authGet("/api/v1/students/learn/path", student))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.levels").isEmpty())
                    .andExpect(jsonPath("$.data.nextLesson").doesNotExist());
        } finally {
            for (LearnUnit unit : published) {
                mockMvc.perform(api.authPost(PATH + "/units/" + unit.getId() + "/publish", admin)).andExpect(status().isOk());
            }
        }
        JsonNode home = api.data(mockMvc.perform(api.authGet("/api/v1/students/home", student))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.hasPublishedLessons").value(true))
                .andExpect(jsonPath("$.data.next.lessonId").isNumber())
                .andReturn());
        mockMvc.perform(api.authGet("/api/v1/students/learn/path", student))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.levels").isNotEmpty())
                .andExpect(jsonPath("$.data.nextLesson.id").value(home.path("next").path("lessonId").asLong()));
    }

    @Test
    @Transactional
    void aQuestionAndAPracticeSetNeedVisibleHeadings() throws Exception {
        String admin = api.adminToken();
        String blank = "\u200B　\u2060";
        mockMvc.perform(api.jsonPost(BANK, admin, publishedQuestion(blank)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Question is required."));
        mockMvc.perform(api.jsonPost(LISTENING, admin, listeningSet(blank)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Title is required."));
    }

    @Test
    void publishingAnOlderQuestionRechecksItsAnswerLabelsWithoutRewritingThem() throws Exception {
        String admin = api.adminToken();
        var draft = new HashMap<>(publishedQuestion("Choose " + uniqueSuffix()));
        draft.put("status", "DRAFT");
        long id = api.id(mockMvc.perform(api.jsonPost(BANK, admin, draft)).andExpect(status().isOk()).andReturn());
        String path = BANK + "/" + id;
        try {
            jdbc.update("update level_check_options set option_text = ? where question_id = ? and correct = 0", "Y\u200Bes", id);
            mockMvc.perform(api.authPost(path + "/publish", admin))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("The answers of a question must all be different."));
            mockMvc.perform(api.authGet(path, admin))
                    .andExpect(jsonPath("$.data.status").value("DRAFT"))
                    .andExpect(jsonPath("$.data.options[1].text").value("Y\u200Bes"));
            assertThat(questionAudit(id)).isEmpty();
            mockMvc.perform(api.jsonPut(path, admin, draft)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(path + "/publish", admin)).andExpect(status().isOk());
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void levelCheckQuestionsNeedExactlyOneRightAnswer() throws Exception {
        String admin = api.adminToken();
        Map<String, Object> question = Map.of(
                "prompt", "What does 你好 mean? " + uniqueSuffix(),
                "hanzi", "你好",
                "skill", "VOCABULARY",
                "difficulty", "EASY",
                "level", "BEGINNER_1",
                "status", "DRAFT",
                "options", List.of(
                        Map.of("text", "Hello", "correct", true, "explanation", "nǐ hǎo = hello"),
                        Map.of("text", "Goodbye", "correct", false, "explanation", "That's 再见")));
        Long id = api.id(mockMvc.perform(api.jsonPost(BANK, admin, question))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("DRAFT"))
                .andExpect(jsonPath("$.data.options[0].correct").value(true))
                .andExpect(jsonPath("$.data.correctPercent").doesNotExist())
                .andReturn());
        try {
            Map<String, Object> twoRight = new HashMap<>(question);
            twoRight.put("options", List.of(
                    Map.of("text", "Hello", "correct", true),
                    Map.of("text", "Hi", "correct", true)));
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, twoRight))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Tick exactly one right answer."));

            Map<String, Object> duplicates = new HashMap<>(question);
            for (String duplicate : List.of("\u00a0mā　", "m\u200Bā", "ma\u0304")) {
                duplicates.put("options", List.of(
                        Map.of("text", "mā", "correct", false),
                        Map.of("text", duplicate, "correct", true)));
                mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, duplicates))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.message").value("The answers of a question must all be different."));
            }
            duplicates.put("options", List.of(
                    Map.of("text", "Hello", "correct", false),
                    Map.of("text", "\u200B", "correct", true)));
            mockMvc.perform(api.jsonPost(BANK, admin, duplicates))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Every answer needs text."));
            assertThat(questionAudit(id)).isEmpty();

            Map<String, Object> published = new HashMap<>(question);
            published.put("status", "PUBLISHED");
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, published))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
            mockMvc.perform(api.authGet(BANK, admin).param("size", "100"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items[?(@.id==" + id + ")].status").value("PUBLISHED"));
            published.put("prompt", question.get("prompt") + " edited");
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, published))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("DRAFT"));
            // The draft being written is not audited; going live, an edit of the live question and going back are.
            assertThat(questionAudit(id)).containsExactlyInAnyOrder(
                    "LEVEL_CHECK_QUESTION_PUBLISH", "LEVEL_CHECK_QUESTION_UPDATE", "LEVEL_CHECK_QUESTION_UNPUBLISH");
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void staleQuestionEditorCannotRestoreAnOldAnswerOrAuditAReplayedSave() throws Exception {
        String admin = api.adminToken();
        String prompt = "Editorial review " + uniqueSuffix();
        var original = publishedQuestion(prompt);
        long id = api.id(mockMvc.perform(api.jsonPost(BANK, admin, original)).andExpect(status().isOk()).andReturn());
        String path = BANK + "/" + id;
        try {
            JsonNode seen = api.data(mockMvc.perform(api.authGet(path, admin)).andExpect(status().isOk()).andReturn());
            String revision = seen.required("revision").asText();
            jdbc.update("update level_check_questions set answered_count = answered_count + 1 where id = ?", id);
            var corrected = new HashMap<>(original);
            corrected.put("options", List.of(Map.of("text", "Yes", "correct", false),
                    Map.of("text", "No", "correct", true)));
            mockMvc.perform(api.jsonPut(path, admin, corrected).param("expectedRevision", revision)).andExpect(status().isOk());
            // The first save succeeded but its acknowledgement was lost.
            mockMvc.perform(api.jsonPut(path, admin, corrected).param("expectedRevision", revision)).andExpect(status().isOk());
            var otherDraft = new HashMap<>(original);
            otherDraft.put("prompt", prompt + " revised");
            var otherSave = mockMvc.perform(api.jsonPut(path, admin, otherDraft).param("expectedRevision", revision));
            JsonNode stored = api.data(mockMvc.perform(api.authGet(path, admin)).andExpect(status().isOk()).andReturn());
            assertThat(stored.at("/options/1/correct").asBoolean()).isTrue();
            assertThat(stored.path("prompt").asText()).isEqualTo(prompt);
            assertThat(stored.path("answeredCount").asInt()).isOne();
            otherSave.andExpect(status().isConflict());
            assertThat(stored.path("revision").asText()).isNotBlank().isNotEqualTo(revision);
            assertThat(questionAudit(id)).containsExactlyInAnyOrder("LEVEL_CHECK_QUESTION_PUBLISH", "LEVEL_CHECK_QUESTION_UPDATE");
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void publishingChecksAnswerOnlyEditsButStatisticsDoNotInvalidateUndo() throws Exception {
        String admin = api.adminToken();
        var draft = new HashMap<>(publishedQuestion("Check answer " + uniqueSuffix()));
        draft.put("status", "DRAFT");
        long id = api.id(mockMvc.perform(api.jsonPost(BANK, admin, draft)).andExpect(status().isOk()).andReturn());
        String path = BANK + "/" + id;
        try {
            draft.put("options", List.of(Map.of("text", "Yes", "correct", false),
                    Map.of("text", "No", "correct", true)));
            mockMvc.perform(api.authPost(path + "/publish", admin)
                            .param("expectedUpdatedAt", "2000-01-01T00:00:00Z"))
                    .andExpect(status().isConflict());
            // The last editor's clock was ahead. Neither the child edit nor publishing may reuse an older version.
            jdbc.update("update level_check_questions set updated_at = ? where id = ?", LocalDateTime.now().plusDays(1), id);
            String original = api.data(mockMvc.perform(api.authGet(path, admin)).andReturn()).required("updatedAt").asText();
            String edited = api.data(mockMvc.perform(api.jsonPut(path, admin, draft)).andExpect(status().isOk())
                    .andReturn()).required("updatedAt").asText();
            assertThat(Instant.parse(edited)).isAfter(Instant.parse(original));
            mockMvc.perform(api.authPost(path + "/publish", admin).param("expectedUpdatedAt", original))
                    .andExpect(status().isConflict());
            assertThat(questionAudit(id)).isEmpty();
            String published = api.data(mockMvc.perform(api.authPost(path + "/publish", admin)
                            .param("expectedUpdatedAt", edited)).andExpect(status().isOk()).andReturn())
                    .required("updatedAt").asText();
            assertThat(Instant.parse(published)).isAfter(Instant.parse(edited));
            jdbc.update("update level_check_questions set answered_count = answered_count + 1 where id = ?", id);
            mockMvc.perform(api.authPost(path + "/unpublish", admin).param("expectedUpdatedAt", edited))
                    .andExpect(status().isConflict());
            mockMvc.perform(api.authPost(path + "/unpublish", admin).param("expectedUpdatedAt", published))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.answeredCount").value(1));
            assertThat(questionAudit(id)).containsExactlyInAnyOrder("LEVEL_CHECK_QUESTION_PUBLISH", "LEVEL_CHECK_QUESTION_UNPUBLISH");
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void questionCreationRetryReturnsTheSameQuestionAndPublishesOnce() throws Exception {
        String admin = api.adminToken();
        String key = UUID.randomUUID().toString();
        String prompt = "Retry question " + uniqueSuffix();
        var body = publishedQuestion(prompt);
        try {
            long id = api.id(mockMvc.perform(api.jsonPost(BANK, admin, body).param("operationId", key))
                    .andExpect(status().isOk()).andReturn());
            mockMvc.perform(api.jsonPost(BANK, admin, body).param("operationId", key)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.id").value(id)).andExpect(jsonPath("$.data.options", hasSize(2)));
            assertThat(jdbc.queryForObject("select count(*) from level_check_questions where prompt = ?", Long.class, prompt))
                    .isEqualTo(1L);
            assertThat(questionAudit(id)).containsExactly("LEVEL_CHECK_QUESTION_PUBLISH");
        } finally {
            jdbc.queryForList("select id from level_check_questions where prompt = ?", Long.class, prompt)
                    .forEach(this::deleteLevelCheckQuestion);
            jdbc.update("delete from operation_receipts where operation_id = ?", key);
        }
    }

    @Test
    void practiceCreationRetryReturnsTheSameSetAndRejectsAChangedRequest() throws Exception {
        String admin = api.adminToken();
        String key = UUID.randomUUID().toString();
        String title = "Retry activity " + uniqueSuffix();
        var body = listeningSet(title);
        try {
            long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, body).param("operationId", key))
                    .andExpect(status().isOk()).andReturn());
            mockMvc.perform(api.jsonPost(LISTENING, admin, body).param("operationId", key)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.id").value(id)).andExpect(jsonPath("$.data.history", hasSize(1)));
            mockMvc.perform(api.jsonPost(LISTENING, admin, listeningSet(title + " edited")).param("operationId", key))
                    .andExpect(status().isConflict());
            assertThat(jdbc.queryForObject("select count(*) from listening_exercises where title = ?", Long.class, title))
                    .isEqualTo(1L);
        } finally {
            jdbc.queryForList("select id from listening_exercises where title in (?, ?)", Long.class, title, title + " edited")
                    .forEach(id -> deletePracticeSet(PracticeType.LISTENING, id));
            jdbc.update("delete from operation_receipts where operation_id = ?", key);
        }
    }

    /** Publish from a row can be undone: the question goes back to a draft, and both steps are audited. */
    @Test
    void aPublishedQuestionGoesBackToADraftWithUndo() throws Exception {
        String admin = api.adminToken();
        Map<String, Object> question = Map.of(
                "prompt", "What does 谢谢 mean? " + uniqueSuffix(),
                "skill", "VOCABULARY", "difficulty", "EASY", "level", "BEGINNER_1", "status", "DRAFT",
                "options", List.of(Map.of("text", "Thank you", "correct", true), Map.of("text", "Sorry", "correct", false)));
        Long id = api.id(mockMvc.perform(api.jsonPost(BANK, admin, question))
                .andExpect(status().isOk()).andReturn());
        String questionPath = BANK + "/" + id;

        try {
            mockMvc.perform(api.authPost(questionPath + "/publish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
            mockMvc.perform(api.authPost(questionPath + "/unpublish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.message").value("Question unpublished."))
                    .andExpect(jsonPath("$.data.status").value("DRAFT"))
                    .andExpect(jsonPath("$.data.options[0].text").value("Thank you"));
            // A draft already stays one, without another entry.
            mockMvc.perform(api.authPost(questionPath + "/unpublish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("DRAFT"));
            assertThat(questionAudit(id))
                    .containsExactlyInAnyOrder("LEVEL_CHECK_QUESTION_PUBLISH", "LEVEL_CHECK_QUESTION_UNPUBLISH");
            mockMvc.perform(api.authPost(BANK + "/999999/unpublish", admin))
                    .andExpect(status().isNotFound());
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    private static Map<String, Object> publishedQuestion(String prompt) {
        return Map.of("prompt", prompt, "skill", "VOCABULARY", "difficulty", "EASY", "level", "BEGINNER_1",
                "status", "PUBLISHED", "options", List.of(Map.of("text", "Yes", "correct", true),
                        Map.of("text", "No", "correct", false)));
    }

    private List<String> questionAudit(Long questionId) {
        return auditEntriesAbout("LEVEL_CHECK_QUESTION", questionId).stream()
                .map(AuditLog::getActionType)
                .toList();
    }

    @Test
    void onlyTheFirstOverlappingRequestPublishesTheSameLevelCheckQuestion() throws Exception {
        String token = api.adminToken();
        var admin = principalFor(ADMIN_EMAIL);
        Map<String, Object> question = Map.of(
                "prompt", "Choose hello " + uniqueSuffix(), "skill", "VOCABULARY", "difficulty", "EASY",
                "level", "BEGINNER_1", "status", "DRAFT",
                "options", List.of(Map.of("text", "你好", "correct", true), Map.of("text", "再见", "correct", false)));
        long id = api.id(mockMvc.perform(api.jsonPost(BANK, token, question)).andExpect(status().isOk()).andReturn());
        try {
            assertSecondPublishRejected("level_check_questions",
                    () -> assertThat(learningPath.publishQuestion(admin, id, null).status()).isEqualTo(PublishStatus.PUBLISHED),
                    BANK + "/" + id + "/publish", token, "This question is already published.");
            assertThat(questionAudit(id)).containsExactly("LEVEL_CHECK_QUESTION_PUBLISH");
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void theLevelCheckBankListsEasyThenMediumThenHardWithinEachLevel() throws Exception {
        JsonNode rows = api.data(mockMvc.perform(api.authGet(BANK, api.adminToken()).param("size", "100"))
                .andExpect(status().isOk())
                .andReturn()).path("items");
        List<String> shown = rows.valueStream()
                .map(row -> row.path("level").asText() + " " + row.path("difficulty").asText())
                .toList();

        // The seeded bank has every step, so an alphabetical order (hard before medium) would show here.
        List<String> order = List.of("BEGINNER_1 EASY", "BEGINNER_1 MEDIUM", "BEGINNER_1 HARD",
                "BEGINNER_2 EASY", "BEGINNER_2 MEDIUM", "BEGINNER_2 HARD",
                "ELEMENTARY EASY", "ELEMENTARY MEDIUM", "ELEMENTARY HARD",
                "INTERMEDIATE EASY", "INTERMEDIATE MEDIUM", "INTERMEDIATE HARD");
        assertThat(shown.stream().distinct()).containsExactlyElementsOf(order);
        assertThat(shown).isSortedAccordingTo(Comparator.comparingInt(order::indexOf));
    }

    /** Many questions ask the same: the list and the log tell them apart by their Chinese, which also finds them. */
    @Test
    void questionsWithOnePromptAreFoundAndToldApartByTheirChinese() throws Exception {
        String admin = api.adminToken();
        String prompt = "Fill in the GAP " + uniqueSuffix();
        Map<String, Object> written = new HashMap<>(publishedQuestion(prompt));
        written.put("hanzi", "我 ＿＿ 喝茶。");
        written.put("status", "DRAFT");
        Map<String, Object> spoken = new HashMap<>(publishedQuestion(prompt));
        spoken.put("skill", "LISTENING");
        spoken.put("audioText", "早上好");
        Long writtenId = api.id(mockMvc.perform(api.jsonPost(BANK, admin, written)).andExpect(status().isOk()).andReturn());
        Long spokenId = api.id(mockMvc.perform(api.jsonPost(BANK, admin, spoken)).andExpect(status().isOk()).andReturn());
        try {
            JsonNode both = api.data(mockMvc.perform(api.authGet(BANK, admin).param("q", prompt.toLowerCase(Locale.ROOT)))
                    .andExpect(status().isOk()).andReturn()).path("items");
            assertThat(both.valueStream().map(row -> row.path("hanzi").asText("") + row.path("audioText").asText("")))
                    .containsExactly("我 ＿＿ 喝茶。", "早上好");
            mockMvc.perform(api.authGet(BANK, admin).param("q", prompt).param("status", "DRAFT"))
                    .andExpect(jsonPath("$.data.totalItems").value(1))
                    .andExpect(jsonPath("$.data.items[0].id").value(writtenId));
            mockMvc.perform(api.authGet(BANK, admin).param("q", "＿＿ 喝茶").param("size", "100"))
                    .andExpect(jsonPath("$.data.items[*].id").value(hasItem(writtenId.intValue())))
                    .andExpect(jsonPath("$.data.items[*].id").value(not(hasItem(spokenId.intValue()))));
            mockMvc.perform(api.authGet(BANK, admin).param("q", "早上好").param("size", "100"))
                    .andExpect(jsonPath("$.data.items[*].id").value(hasItem(spokenId.intValue())));
            mockMvc.perform(api.authGet(BANK, admin).param("status", "archived"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Unknown status."));

            mockMvc.perform(api.authPost(BANK + "/" + writtenId + "/publish", admin)).andExpect(status().isOk());
            assertThat(List.of(writtenId, spokenId)).extracting(id -> auditEntriesAbout("LEVEL_CHECK_QUESTION", id).getFirst())
                    .extracting(AuditLog::getTargetLabel)
                    .containsExactly(prompt + " · 我 ＿＿ 喝茶。", prompt + " · 早上好");
        } finally {
            deleteLevelCheckQuestion(writtenId);
            deleteLevelCheckQuestion(spokenId);
        }
    }

    @Test
    void listeningQuestionsNeedAudioBeforePublishingAndFailedUpdatesKeepTheirOptions() throws Exception {
        String admin = api.adminToken();
        Map<String, Object> question = new HashMap<>(Map.of(
                "prompt", "Listen and choose " + uniqueSuffix(),
                "skill", "LISTENING", "difficulty", "EASY", "level", "BEGINNER_1", "status", "DRAFT",
                "options", List.of(Map.of("text", "Hello", "correct", true), Map.of("text", "Goodbye", "correct", false))));
        Long id = api.id(mockMvc.perform(api.jsonPost(BANK, admin, question))
                .andExpect(status().isOk()).andReturn());
        try {
            question.put("status", "PUBLISHED");
            for (String empty : List.of("\u00a0　", "\u200B\u2060")) {
                question.put("audioText", empty);
                mockMvc.perform(api.jsonPost(BANK, admin, question))
                        .andExpect(status().isBadRequest());
                mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, question))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.message").value("Every listening question needs the Chinese that is read aloud."));
            }
            mockMvc.perform(api.authGet(BANK + "/" + id, admin))
                    .andExpect(jsonPath("$.data.status").value("DRAFT"))
                    .andExpect(jsonPath("$.data.options[0].text").value("Hello"))
                    .andExpect(jsonPath("$.data.options[0].correct").value(true));
            // Publishing the saved question checks it as it is saved: it has no audio yet.
            mockMvc.perform(api.authPost(BANK + "/" + id + "/publish", admin))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Every listening question needs the Chinese that is read aloud."));
            question.put("audioText", "  你好  ");
            // The answers keep their option rows (and ids) by position: a student part-way through a level check keeps
            // the answers already given when a question is corrected.
            List<Long> optionIds = levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(id).stream()
                    .map(LevelCheckOption::getId)
                    .toList();
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"))
                    .andExpect(jsonPath("$.data.audioText").value("你好"));
            assertThat(levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(id))
                    .extracting(LevelCheckOption::getId)
                    .containsExactlyElementsOf(optionIds);

            question.put("options", List.of(
                    Map.of("text", "Hello!", "correct", true),
                    Map.of("text", "Goodbye", "correct", false),
                    Map.of("text", "Thank you", "correct", false)));
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.options[0].text").value("Hello!"))
                    .andExpect(jsonPath("$.data.options.length()").value(3));
            List<LevelCheckOption> grown = levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(id);
            assertThat(grown.subList(0, 2)).extracting(LevelCheckOption::getId).containsExactlyElementsOf(optionIds);
            question.put("options", List.of(Map.of("text", "Hello", "correct", true), Map.of("text", "Hi", "correct", false)));
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, question))
                    .andExpect(jsonPath("$.data.options.length()").value(2));
            assertThat(levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(id))
                    .extracting(LevelCheckOption::getId)
                    .containsExactlyElementsOf(optionIds);

            // Back to a draft, then published as saved: only the status changes.
            question.put("status", "DRAFT");
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, question))
                    .andExpect(jsonPath("$.data.status").value("DRAFT"));
            mockMvc.perform(api.authPost(BANK + "/" + id + "/publish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"))
                    .andExpect(jsonPath("$.data.audioText").value("你好"))
                    .andExpect(jsonPath("$.data.options[1].text").value("Hi"));
            mockMvc.perform(api.authPost(BANK + "/" + id + "/publish", admin))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("This question is already published."));
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void thePracticeLibraryListsFiltersAndShowsSets() throws Exception {
        String admin = api.adminToken();
        mockMvc.perform(api.authGet(LIBRARY, admin).param("size", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(greaterThanOrEqualTo(30)))
                .andExpect(jsonPath("$.data.items.length()").value(10));
        JsonNode listening = api.data(mockMvc.perform(api.authGet(LIBRARY, admin).param("type", "listening").param("size", "50"))
                .andExpect(status().isOk())
                .andReturn());
        assertThat(listening.path("items")).isNotEmpty();
        listening.path("items").forEach(row -> assertThat(row.path("type").asText()).isEqualTo("LISTENING"));
        mockMvc.perform(api.authGet(LIBRARY, admin).param("type", "quizzes"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.authGet(LIBRARY, admin).param("q", "campus words"))
                .andExpect(jsonPath("$.data.items[0].title").value("Campus Words"));
        mockMvc.perform(api.authGet(LIBRARY, admin).param("type", "poems"))
                .andExpect(status().isBadRequest());

        JsonNode seeded = api.data(mockMvc.perform(api.authGet(LIBRARY, admin).param("q", "At the Café")).andReturn())
                .path("items").get(0);
        long setId = seeded.path("id").asLong();
        mockMvc.perform(api.authGet(LISTENING + "/" + setId, admin))
                .andExpect(jsonPath("$.data.items.length()").value(5))
                .andExpect(jsonPath("$.data.items[0].audioText").value("一杯茶"))
                .andExpect(jsonPath("$.data.items[0].correctIndex").value(0))
                .andExpect(jsonPath("$.data.createdBy").doesNotExist())
                .andExpect(jsonPath("$.data.playedBy").isNumber())
                .andExpect(jsonPath("$.data.history[0].action").value("CREATED"));
    }

    @Test
    @Transactional
    void librarySearchPagesLiteralTitlesAcrossTypes() throws Exception {
        String admin = api.adminToken();
        String marker = "Library " + uniqueSuffix();
        String keyword = marker + " shèng_4%";
        String cards = marker + " SHÈNG_4% cards";
        String listening = keyword + " listening";
        jdbc.update("""
                insert into flashcards (title, xp_reward, content_status, created_at, updated_at) values
                    (?, 0, 'DRAFT', now() - interval 1 day, now() - interval 1 day),
                    (?, 0, 'DRAFT', now(), now()),
                    (?, 0, 'DRAFT', now(), now()),
                    (?, 0, 'DRAFT', now(), now())
                """, cards, marker + " sheng_4%", marker + " shèngX4%", marker + " shèng_4");
        jdbc.update("""
                insert into listening_exercises (title, question_payload, xp_reward, content_status, created_at, updated_at)
                values (?, '{"questions":[]}', 0, 'DRAFT', now(), now())
                """, listening);

        mockMvc.perform(api.authGet(LIBRARY, admin).param("q", keyword).param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(2))
                .andExpect(jsonPath("$.data.items[*].title").value(contains(listening)))
                .andExpect(jsonPath("$.data.items[0].type").value("LISTENING"));
        mockMvc.perform(api.authGet(LIBRARY, admin).param("q", keyword).param("size", "1").param("page", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[*].title").value(contains(cards)))
                .andExpect(jsonPath("$.data.items[0].type").value("FLASHCARDS"));
        mockMvc.perform(api.authGet(LIBRARY, admin).param("q", keyword).param("size", "1").param("page", "2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty())
                .andExpect(jsonPath("$.data.totalItems").value(2));
    }

    @Test
    void publishingAnOlderSetRechecksTheSavedMaterialBeforeAnnouncingIt() throws Exception {
        String admin = api.adminToken();
        var draft = listeningSet("Old draft " + uniqueSuffix());
        long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, draft)).andExpect(status().isOk()).andReturn());
        String path = LISTENING + "/" + id;
        try {
            jdbc.update("""
                    update listening_exercises
                    set question_payload = json_set(question_payload, '$.questions[0].audioText', ?) where id = ?
                    """, "\u200B", id);
            mockMvc.perform(api.authPost(path + "/publish", admin))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Every listening question needs the Chinese that is read aloud."));
            mockMvc.perform(api.authGet(path, admin))
                    .andExpect(jsonPath("$.data.status").value("DRAFT"))
                    .andExpect(jsonPath("$.data.history[*].action", contains("CREATED")));
            mockMvc.perform(api.jsonPut(path, admin, draft)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(path + "/publish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items[0].audioText").value("红色"));
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    @Test
    @Transactional
    void anArchivedSetRejectsEvenAnIdenticalSaveAndKeepsItsHistory() throws Exception {
        String admin = api.adminToken();
        var body = listeningSet("Archived " + uniqueSuffix());
        Long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, body))
                .andExpect(status().isOk()).andReturn());
        String path = LISTENING + "/" + id;
        mockMvc.perform(api.authPost(path + "/archive", admin)).andExpect(status().isOk());

        mockMvc.perform(api.jsonPut(path, admin, body))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Restore this set before you edit it."));
        mockMvc.perform(api.authPost(path + "/publish", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Restore this set instead of publishing it."));
        mockMvc.perform(api.authPost(path + "/unpublish", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Only a published set can be unpublished."));
        mockMvc.perform(api.authGet(path, admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ARCHIVED"))
                .andExpect(jsonPath("$.data.history[*].action", contains("ARCHIVED", "CREATED")));
    }

    @Test
    void newSetsStartAsDraftsAndMoveThroughPublishUnpublishArchiveRestore() throws Exception {
        String admin = api.adminToken();
        String student = api.registerStudent(uniqueEmail("library-student"));
        String learnerEmail = uniqueEmail("library-active-learner");
        String title = "Colours Heard " + uniqueSuffix();
        Map<String, Object> body = listeningSet(title);
        mockMvc.perform(api.jsonPost(LISTENING, admin, Map.of("title", title, "items", List.of())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Add at least one item to this set."));
        // The XP follows the rule (3 an answer), whatever the request says.
        Long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("DRAFT"))
                .andExpect(jsonPath("$.data.xpReward").value(3))
                .andExpect(jsonPath("$.data.createdBy").isNotEmpty())
                .andReturn());
        try {
            String setPath = LISTENING + "/" + id;
            // The library lists the newly created draft set.
            mockMvc.perform(api.authGet(LIBRARY, admin).param("q", title))
                    .andExpect(jsonPath("$.data.items[0].id").value(id))
                    .andExpect(jsonPath("$.data.items[0].status").value("DRAFT"));
            String studentPath = "/api/v1/students/practice/listening/sets/" + id;
            mockMvc.perform(api.authGet(studentPath, student)).andExpect(status().isNotFound());
            // A learner who earned XP lately hears of the set once it is published, once.
            api.registerStudentAccount(learnerEmail);
            earnXp(learnerEmail, LocalDateTime.now());

            // A draft nobody needs is put away without going live, and its Undo brings the draft back.
            mockMvc.perform(api.authPost(setPath + "/archive", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("ARCHIVED"));
            mockMvc.perform(api.authPost(setPath + "/archive", admin))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("This set is already archived."));
            mockMvc.perform(api.authPost(setPath + "/unarchive", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("DRAFT"));
            assertThat(notificationsOf(learnerEmail)).isEmpty();
            mockMvc.perform(api.authPost(setPath + "/publish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
            mockMvc.perform(api.authGet(studentPath, student)).andExpect(status().isOk());

            mockMvc.perform(api.authPost(setPath + "/unpublish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("DRAFT"));
            // The same for a set taken back to draft: Undo does not put it live again.
            mockMvc.perform(api.authPost(setPath + "/archive", admin)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(setPath + "/unarchive", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("DRAFT"));
            mockMvc.perform(api.authGet(studentPath, student)).andExpect(status().isNotFound());

            mockMvc.perform(api.authPost(setPath + "/publish", admin))
                    .andExpect(status().isOk());
            assertThat(notificationsOf(learnerEmail)).singleElement().satisfies(notification -> {
                assertThat(notification.getTitle()).isEqualTo("New in Practice");
                assertThat(notification.getMessage()).isEqualTo("A new listening set is ready: “" + title + "”.");
                assertThat(notification.getTargetPath()).isEqualTo("/student/practice/listening?set=" + id);
            });
            mockMvc.perform(api.authPost(setPath + "/archive", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("ARCHIVED"));
            mockMvc.perform(api.authGet(studentPath, student)).andExpect(status().isNotFound());
            // A restored set is a draft again (A4.19): an admin publishes it once it is checked.
            mockMvc.perform(api.authPost(setPath + "/restore", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("DRAFT"))
                    .andExpect(jsonPath("$.data.history[0].action").value("RESTORED"))
                    .andExpect(jsonPath("$.data.history.length()").value(10));
            mockMvc.perform(api.authGet(studentPath, student)).andExpect(status().isNotFound());

            // An edit of the draft is not audited: its History stays as it was.
            Map<String, Object> edited = new HashMap<>(body);
            edited.put("title", title + " (edited)");
            mockMvc.perform(api.jsonPut(setPath, admin, edited))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.title").value(title + " (edited)"))
                    .andExpect(jsonPath("$.data.status").value("DRAFT"))
                    .andExpect(jsonPath("$.data.history[0].action").value("RESTORED"))
                    .andExpect(jsonPath("$.data.history.length()").value(10));

            // Undo of Restore returns it to the archive, keeping any edits made after the restore.
            mockMvc.perform(api.authPost(setPath + "/archive", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("ARCHIVED"))
                    .andExpect(jsonPath("$.data.title").value(title + " (edited)"))
                    .andExpect(jsonPath("$.data.history[0].action").value("ARCHIVED"));
            // The Undo of that archiving puts back the restored draft it was, unlike Restore from a published set.
            mockMvc.perform(api.authPost(setPath + "/unarchive", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("DRAFT"))
                    .andExpect(jsonPath("$.data.history[0].action").value("RESTORED"));
            mockMvc.perform(api.authPost(setPath + "/unarchive", admin))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Only an archived set can be restored."));
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    @Test
    void editingPublishedQuestionsRejectsStaleGradesAndArchivingStillAllowsReceipts() throws Exception {
        String admin = api.adminToken();
        String student = api.registerStudent(uniqueEmail("live-edit"));
        String title = "Live edit " + uniqueSuffix();
        long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, listeningSet(title)))
                .andExpect(status().isOk()).andReturn());
        String edit = LISTENING + "/" + id;
        String play = "/api/v1/students/practice/listening/sets/" + id;
        try {
            mockMvc.perform(api.authPost(edit + "/publish", admin)).andExpect(status().isOk());
            String revision = api.data(mockMvc.perform(api.authGet(play, student)).andReturn()).required("revision").asText();
            // Even older clients that omit expectedRevision must not invalidate a run on an unchanged save.
            mockMvc.perform(api.jsonPut(edit, admin, listeningSet(title))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.history", hasSize(2)));
            mockMvc.perform(api.authGet(play, student)).andExpect(jsonPath("$.data.revision").value(revision));
            // The questions are the same, so a run goes on after a new title, a new level or an undone unpublish.
            var renamed = new HashMap<>(listeningSet(title + " (fixed)"));
            renamed.put("hskLevel", 2);
            mockMvc.perform(api.jsonPut(edit, admin, renamed)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(edit + "/unpublish", admin)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(edit + "/publish", admin)).andExpect(status().isOk());
            mockMvc.perform(api.authGet(play, student)).andExpect(jsonPath("$.data.revision").value(revision));
            mockMvc.perform(api.jsonPut(edit, admin, listeningSet(title))).andExpect(status().isOk());
            var answer = Map.of("itemKey", "0", "answer", "red", "confidence", "SURE");
            var result = Map.of("answers", List.of(answer));
            String check = play + "/check?expectedRevision=" + revision;
            String finish = play + "/complete?expectedRevision=" + revision;
            String checkKey = UUID.randomUUID().toString();
            String finishKey = UUID.randomUUID().toString();
            mockMvc.perform(api.jsonPost(check, student, answer).param("operationId", checkKey))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.correct").value(true));
            mockMvc.perform(api.jsonPost(finish, student, result).param("operationId", finishKey))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.xp.xpEarned").value(3));
            // Keep the parent fields identical while correcting a child item.
            mockMvc.perform(api.jsonPut(edit, admin, listeningSet(title, true))).andExpect(status().isOk());
            mockMvc.perform(api.jsonPost(check, student, answer)).andExpect(status().isConflict());
            mockMvc.perform(api.jsonPost(finish, student, result)).andExpect(status().isConflict());
            mockMvc.perform(api.authPost(edit + "/archive", admin)).andExpect(status().isOk());
            mockMvc.perform(api.jsonPost(check, student, answer).param("operationId", checkKey))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.correct").value(true));
            mockMvc.perform(api.jsonPost(finish, student, result).param("operationId", finishKey))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.xp.xpEarned").value(3));
            mockMvc.perform(api.jsonPost(finish, student, result).param("operationId", UUID.randomUUID().toString()))
                    .andExpect(status().isNotFound());
            mockMvc.perform(api.jsonPost(finish, api.registerStudent(uniqueEmail("other-edit")), result)
                    .param("operationId", finishKey)).andExpect(status().isConflict());
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    @Test
    void retryingAnEditComparesTilesAndStrokesAsStored() throws Exception {
        String admin = api.adminToken();
        // Shared editor fields that a set type does not store cannot invalidate a retry.
        assertEditRetry(admin, PracticeType.FLASHCARDS, "flashcards", Map.of(
                "title", "Cards", "items", List.of(Map.of("hanzi", "茶", "meaning", "tea", "prompt", "unused"),
                        Map.of("hanzi", "水", "meaning", "water"))));
        assertEditRetry(admin, PracticeType.TRACING, "tracing", Map.of(
                "title", "Write", "strokeCount", 4, "items", List.of(Map.of("hanzi", "中"))));
        assertEditRetry(admin, PracticeType.DRAG_DROP, "drag-drop", Map.of(
                "title", "Build", "items", List.of(Map.of("hanzi", "我　 喜欢  茶", "meaning", "I like tea",
                        "distractors", "爱  水"))));
        assertEditRetry(admin, PracticeType.TYPING, "typing", Map.of(
                "title", "Type", "items", List.of(Map.of("hanzi", "谢谢", "pinyin", "xièxie", "meaning", "Thanks",
                        "distractors", "写写  斜斜 写写"))));
    }

    private void assertEditRetry(String admin, PracticeType type, String slug, Map<String, Object> body) throws Exception {
        String url = LIBRARY + "/" + slug;
        JsonNode created = api.data(mockMvc.perform(api.jsonPost(url, admin, body)).andExpect(status().isOk()).andReturn());
        long id = created.required("id").asLong();
        try {
            var edit = new HashMap<>(body);
            edit.put("title", "New title " + uniqueSuffix());
            String revision = created.required("revision").asText();
            JsonNode saved = api.data(mockMvc.perform(api.jsonPut(url + "/" + id, admin, edit)
                    .param("expectedRevision", revision)).andExpect(status().isOk()).andReturn());
            JsonNode retry = api.data(mockMvc.perform(api.jsonPut(url + "/" + id, admin, edit)
                    .param("expectedRevision", revision)).andExpect(status().isOk()).andReturn());
            assertThat(retry).isEqualTo(saved);
        } finally {
            deletePracticeSet(type, id);
        }
    }

    @Test
    void overlappingEditsPreserveTheSavedContentAndAnIdenticalRetryKeepsItsRevision() throws Exception {
        String firstEditor = api.adminToken();
        String secondEditor = api.adminToken();
        var original = listeningSet("Revision test " + uniqueSuffix());
        JsonNode created = api.data(mockMvc.perform(api.jsonPost(LISTENING, firstEditor, original))
                .andExpect(status().isOk()).andReturn());
        long id = created.path("id").asLong();
        String path = LISTENING + "/" + id;
        String revision = created.path("revision").asText();
        try {
            mockMvc.perform(api.authGet(path, secondEditor)).andExpect(jsonPath("$.data.revision").value(revision));
            var first = listeningSet("Saved by first editor");
            JsonNode saved = api.data(mockMvc.perform(api.jsonPut(path, firstEditor, first).param("expectedRevision", revision))
                    .andExpect(status().isOk()).andReturn());
            String newRevision = saved.path("revision").asText();
            assertThat(newRevision).hasSize(64).isNotEqualTo(revision);
            mockMvc.perform(api.jsonPut(path, secondEditor, listeningSet("Second editor's draft")).param("expectedRevision", revision))
                    .andExpect(status().isConflict());
            mockMvc.perform(api.jsonPut(path, firstEditor, first).param("expectedRevision", revision))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.revision").value(newRevision));
            mockMvc.perform(api.authGet(path, secondEditor)).andExpect(jsonPath("$.data.title").value("Saved by first editor"));
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    @Test
    void statusChangesAndUndoCannotAffectANewerPracticeSet() throws Exception {
        String admin = api.adminToken();
        String title = "Practice status " + uniqueSuffix();
        long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, listeningSet(title)))
                .andExpect(status().isOk()).andReturn());
        String path = LISTENING + "/" + id;
        try {
            String old = api.data(mockMvc.perform(api.authGet(LIBRARY, admin).param("q", title))
                    .andExpect(status().isOk()).andReturn()).at("/items/0/updatedAt").asText();
            JsonNode edited = api.data(mockMvc.perform(api.jsonPut(path, admin, listeningSet(title, true)))
                    .andExpect(status().isOk()).andReturn());
            mockMvc.perform(api.authPost(path + "/publish", admin).param("expectedUpdatedAt", old))
                    .andExpect(status().isConflict());
            assertThat(auditEntriesAbout(PracticeType.LISTENING.referenceType(), id))
                    .extracting(AuditLog::getActionType).containsExactly("PRACTICE_SET_CREATE");

            // History must show the actual transition order even after a server clock correction.
            jdbc.update("update audit_logs set created_at = now() + interval 1 day where target_type = ? and target_id = ?",
                    PracticeType.LISTENING.referenceType(), id);
            JsonNode current = edited;
            for (String action : List.of("publish", "unpublish", "publish", "archive", "unarchive", "archive", "restore")) {
                mockMvc.perform(api.authPost(path + "/" + action, admin).param("expectedUpdatedAt", old))
                        .andExpect(status().isConflict());
                old = current.required("updatedAt").asText();
                current = api.data(mockMvc.perform(api.authPost(path + "/" + action, admin)
                                .param("expectedUpdatedAt", old))
                        .andExpect(status().isOk()).andReturn());
                assertThat(current.required("updatedAt").asText()).isNotEqualTo(old);
            }
            assertThat(current.at("/history/0/action").asText()).isEqualTo("RESTORED");
            // Same state and fields as the first edited draft, after two trips through the archive.
            mockMvc.perform(api.authPost(path + "/publish", admin)
                            .param("expectedUpdatedAt", edited.required("updatedAt").asText()))
                    .andExpect(status().isConflict());
            mockMvc.perform(api.authGet(path, admin)).andExpect(jsonPath("$.data.status").value("DRAFT"));
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    @Test
    void overlappingPublishesOfOneDraftAreAuditedOnce() throws Exception {
        String token = api.adminToken();
        long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, token,
                        listeningSet("Publish together " + uniqueSuffix())))
                .andExpect(status().isOk()).andReturn());
        var admin = principalFor(ADMIN_EMAIL);
        try {
            assertSecondPublishRejected("listening_exercises",
                    () -> assertThat(library.publish(admin, PracticeType.LISTENING, id, null).status())
                            .isEqualTo(ContentStatus.PUBLISHED),
                    LISTENING + "/" + id + "/publish", token, "This set is already published.");
            // Sets of two types can share a title, so the entries name the type.
            assertThat(auditEntriesAbout(PracticeType.LISTENING.referenceType(), id))
                    .extracting(AuditLog::getActionType, AuditLog::getDescription)
                    .containsExactly(tuple("PRACTICE_SET_PUBLISH", "Admin published a listening set."),
                            tuple("PRACTICE_SET_CREATE", "Admin created a listening set as a draft."));
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    private void assertSecondPublishRejected(String table, Runnable firstPublish, String endpoint, String token,
            String expectedMessage) throws Exception {
        withRowLock(jdbc, table, readCommitted(transactionManager), firstPublish, () -> mockMvc.perform(api.authPost(endpoint, token))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(expectedMessage)));
    }

    /**
     * The Undo of Archive puts a published set back as it was, published (A4.14), where Restore from the list makes it a
     * draft (A4.19). Edits of a published set are audited and show in its History; edits of a draft are not.
     */
    @Test
    void anUndoneArchiveIsPublishedAgainAndOnlyLiveEditsAreAudited() throws Exception {
        String admin = api.adminToken();
        String title = "Numbers Heard " + uniqueSuffix();
        Map<String, Object> body = new HashMap<>(Map.of("title", title, "hskLevel", 1, "items", List.of(
                Map.of("prompt", "Which number?", "audioText", "三",
                        "options", List.of(Map.of("text", "three"), Map.of("text", "four")), "correctIndex", 0))));
        Long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, body)).andExpect(status().isOk()).andReturn());
        String set = LISTENING + "/" + id;
        String student = api.registerStudent(uniqueEmail("library-unarchive-student"));
        String studentPath = "/api/v1/students/practice/listening/sets/" + id;
        try {
            body.put("title", title + " (draft edit)");
            mockMvc.perform(api.jsonPut(set, admin, body))
                    .andExpect(jsonPath("$.data.history.length()").value(1))
                    .andExpect(jsonPath("$.data.history[0].action").value("CREATED"));
            mockMvc.perform(api.authPost(set + "/publish", admin)).andExpect(status().isOk());
            body.put("title", title + " (live edit)");
            mockMvc.perform(api.jsonPut(set, admin, body))
                    .andExpect(jsonPath("$.data.history[0].action").value("UPDATED"))
                    .andExpect(jsonPath("$.data.history.length()").value(3));
            mockMvc.perform(api.authPost(set + "/archive", admin))
                    .andExpect(jsonPath("$.data.status").value("ARCHIVED"));
            mockMvc.perform(api.authGet(studentPath, student)).andExpect(status().isNotFound());

            mockMvc.perform(api.authPost(set + "/unarchive", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"))
                    .andExpect(jsonPath("$.data.history[0].action").value("PUBLISHED"));
            mockMvc.perform(api.authGet(studentPath, student)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(set + "/unarchive", admin)).andExpect(status().isBadRequest());
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    /** The waiting item holds the old key: it would clear only when the learner repeats the answer that was wrong. */
    @Test
    void correctingAnAnswerTakesTheItemOffTheRevisionList() throws Exception {
        String admin = api.adminToken();
        String student = api.registerStudent(uniqueEmail("library-corrected"));
        var options = List.of(Map.of("text", "water"), Map.of("text", "milk"));
        Map<String, Object> water = Map.of("prompt", "What does 水 mean?", "audioText", "水", "options", options, "correctIndex", 1);
        Map<String, Object> tea = Map.of("prompt", "What does 茶 mean?", "audioText", "茶",
                "options", List.of(Map.of("text", "tea"), Map.of("text", "rice")), "correctIndex", 0);
        Map<String, Object> body = new HashMap<>(
                Map.of("title", "Wrong key " + uniqueSuffix(), "hskLevel", 1, "items", List.of(water, tea)));
        Long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, body)).andExpect(status().isOk()).andReturn());
        String play = "/api/v1/students/practice/listening/sets/" + id;
        try {
            mockMvc.perform(api.authPost(LISTENING + "/" + id + "/publish", admin)).andExpect(status().isOk());
            JsonNode items = api.data(mockMvc.perform(api.authGet(play, student)).andReturn()).path("items");
            for (var wrong : List.of(Map.of("itemKey", items.get(0).path("key").asText(), "answer", "water"),
                    Map.of("itemKey", items.get(1).path("key").asText(), "answer", "rice"))) {
                mockMvc.perform(api.jsonPost(play + "/check", student, wrong))
                        .andExpect(jsonPath("$.data.correct").value(false));
            }
            mockMvc.perform(api.authGet("/api/v1/students/mistakes", student)).andExpect(jsonPath("$.data.practice").value(2));

            // Written differently, the old answer is still right.
            body.put("items", List.of(water, Map.of("prompt", "What does 茶 mean?", "audioText", "茶",
                    "options", List.of(Map.of("text", "Tea."), Map.of("text", "rice")), "correctIndex", 0)));
            mockMvc.perform(api.jsonPut(LISTENING + "/" + id, admin, body)).andExpect(status().isOk());
            mockMvc.perform(api.authGet("/api/v1/students/mistakes", student)).andExpect(jsonPath("$.data.practice").value(2));

            Map<String, Object> corrected = new HashMap<>(water);
            corrected.put("correctIndex", 0);
            // The other question is replaced altogether: what the learner missed there is still true.
            body.put("items", List.of(corrected, Map.of("prompt", "What does 饭 mean?", "audioText", "饭",
                    "options", List.of(Map.of("text", "rice"), Map.of("text", "tea")), "correctIndex", 0)));
            mockMvc.perform(api.jsonPut(LISTENING + "/" + id, admin, body)).andExpect(status().isOk());

            mockMvc.perform(api.authGet("/api/v1/students/mistakes", student))
                    .andExpect(jsonPath("$.data.practice").value(1))
                    .andExpect(jsonPath("$.data.page.items[0].prompt").value("What does 茶 mean?"));
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    /**
     * The first item has a mistake in the word or its meaning, whichever the learner is asked, and is corrected. The second
     * is replaced altogether, so what the learner missed there stays on the list.
     */
    @Test
    void correctingEitherSideOfAnItemTakesItOffTheRevisionList() throws Exception {
        assertOnlyTheReplacedItemStays(PracticeType.FLASHCARDS, "香蕉",
                List.of(pair("平果", "apple"), pair("香蕉", "banana")), List.of(pair("苹果", "apple"), pair("牛奶", "milk")));
        assertOnlyTheReplacedItemStays(PracticeType.MATCHING, "香蕉",
                List.of(pair("平果", "apple"), pair("香蕉", "banana")), List.of(pair("苹果", "apple"), pair("牛奶", "milk")));
        assertOnlyTheReplacedItemStays(PracticeType.TYPING, "香蕉",
                List.of(pair("苹果", "pear"), pair("香蕉", "banana")), List.of(pair("苹果", "apple"), pair("牛奶", "milk")));
        assertOnlyTheReplacedItemStays(PracticeType.DRAG_DROP, "我喝水",
                List.of(pair("我 吃 苹果", "I drink an apple."), pair("我 喝 水", "I drink water.")),
                List.of(pair("我 吃 苹果", "I eat an apple."), pair("他 喝 茶", "He drinks tea.")));
        // In Listening the word can be read aloud, asked about and answered: with English answers or with Chinese ones.
        assertOnlyTheReplacedItemStays(PracticeType.LISTENING, "What does 水 mean?",
                List.of(heard("What does 平果 mean?", "平果", "apple", "banana"), heard("What does 水 mean?", "水", "water", "milk")),
                List.of(heard("What does 苹果 mean?", "苹果", "apple", "banana"), heard("What does 饭 mean?", "饭", "rice", "tea")));
        // Two slips put right in one save.
        assertOnlyTheReplacedItemStays(PracticeType.LISTENING, "What does 水 mean?",
                List.of(heard("Which fruit is it?", "平果", "平果", "香焦"), heard("What does 水 mean?", "水", "water", "milk")),
                List.of(heard("Which fruit is it?", "苹果", "苹果", "香蕉"), heard("What does 饭 mean?", "饭", "rice", "tea")));
        assertOnlyTheReplacedItemStays(PracticeType.LISTENING, "What does 水 mean?",
                List.of(heard("Which fruit is it?", "平果", "平果", "香蕉"), heard("What does 水 mean?", "水", "water", "milk")),
                List.of(heard("Which fruit is it?", "苹果", "苹果", "香蕉"), heard("What does 饭 mean?", "饭", "rice", "tea")));
    }

    /** What was put right beside the question and the answer reaches the learners who have the item waiting. */
    @Test
    void anItemThatStaysTheSameExerciseIsAskedInRevisionAsItIsNow() throws Exception {
        for (PracticeType type : List.of(PracticeType.FLASHCARDS, PracticeType.MATCHING, PracticeType.TYPING)) {
            withMissedSet(type, List.of(word("谢谢", "xièxiè", "thank you"), word("水", "shuǐ", "water")), (edit, revision) -> {
                edit.save(List.of(word("谢谢", "xièxie", "thank you"), word("水", "shuǐ", "water")));
                assertThat(revision.verdict("thank you", type == PracticeType.TYPING ? "谢谢" : "thank you").path("pinyin").asText())
                        .isEqualTo("xièxie");
                assertThat(revision.questions()).hasSize(2);
            });
        }
        // The wording and a wrong answer of a listening question, both in one save.
        withMissedSet(PracticeType.LISTENING, List.of(heard("Wat does it mean?", "谢谢", "thank you", "sory"),
                heard("What does 水 mean?", "水", "water", "milk")), (edit, revision) -> {
            edit.save(List.of(heard("What does it mean?", "谢谢", "thank you", "sorry"),
                    heard("What does 水 mean?", "水", "water", "milk")));
            JsonNode asked = revision.question("谢谢");
            assertThat(asked.path("prompt").asText()).isEqualTo("What does it mean?");
            assertThat(asked.path("options").findValuesAsText("text")).containsExactlyInAnyOrder("thank you", "sorry");
        });
        // The meanings of the other cards are the wrong answers of a card.
        for (PracticeType type : List.of(PracticeType.FLASHCARDS, PracticeType.MATCHING)) {
            withMissedSet(type, List.of(word("看", "kàn", "to look"), word("见", "jiàn", "to loook")), (edit, revision) -> {
                edit.save(List.of(word("看", "kàn", "to look"), word("见", "jiàn", "to see")));
                assertThat(revision.questions()).singleElement().satisfies(asked ->
                        assertThat(asked.path("options").findValuesAsText("text")).containsExactlyInAnyOrder("to look", "to see"));
            });
        }
    }

    /** Splitting the tiles makes no other exercise, so the learner's item is still found by the correction after it. */
    @Test
    void aSentenceSplitIntoOtherTilesIsStillCorrectedLater() throws Exception {
        var tea = word("他 喝 茶", "tā hē chá", "He drinks tea.");
        withMissedSet(PracticeType.DRAG_DROP, List.of(word("我 九点 起床", "wǒ jiǔdiǎn qǐchuang", "I get up at nine."), tea),
                (edit, revision) -> {
                    edit.save(List.of(word("我 九 点 起床", "wǒ jiǔ diǎn qǐchuáng", "I get up at nine."), tea));
                    assertThat(revision.question("I get up at nine.").path("tiles").valueStream().map(JsonNode::asText))
                            .contains("九", "点").doesNotContain("九点");
                    assertThat(revision.verdict("I get up at nine.", "我 九 点 起床").path("pinyin").asText())
                            .isEqualTo("wǒ jiǔ diǎn qǐchuáng");

                    edit.save(List.of(word("我 八 点 起床", "wǒ bā diǎn qǐchuáng", "I get up at nine."), tea));
                    assertThat(revision.questions()).singleElement().satisfies(asked ->
                            assertThat(asked.path("meaning").asText()).isEqualTo("He drinks tea."));
                });
    }

    @FunctionalInterface
    private interface EditSet {
        void save(List<Map<String, Object>> items) throws Exception;
    }

    @FunctionalInterface
    private interface RevisionSteps {
        void run(EditSet edit, Revision revision) throws Exception;
    }

    /** The Revision list of one learner, as its session asks the items. */
    private final class Revision {
        private static final String REVIEW = "/api/v1/students/mistakes/review";
        private final String student;

        private Revision(String student) {
            this.student = student;
        }

        JsonNode mistakes() throws Exception {
            return api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes", student))
                    .andExpect(status().isOk()).andReturn());
        }

        List<JsonNode> questions() throws Exception {
            return api.data(mockMvc.perform(api.authGet(REVIEW, student)).andReturn()).required("questions").valueStream().toList();
        }

        /** The item that shows this word, meaning or audio. */
        JsonNode question(String shown) throws Exception {
            return questions().stream().filter(asked -> Stream.of("hanzi", "meaning", "audioText")
                    .anyMatch(field -> shown.equals(asked.path(field).asText()))
                    || asked.path("options").findValuesAsText("text").contains(shown)).findFirst().orElseThrow();
        }

        JsonNode verdict(String shown, String answer) throws Exception {
            JsonNode result = api.data(mockMvc.perform(api.jsonPost(REVIEW + "/check", student,
                    Map.of("questionId", question(shown).required("id").asLong(), "answer", answer))).andReturn());
            assertThat(result.path("correct").asBoolean()).isTrue();
            return result;
        }
    }

    /** A learner misses every item of a published set; the steps edit it and look at the learner's Revision list. */
    private void withMissedSet(PracticeType type, List<Map<String, Object>> items, RevisionSteps steps) throws Exception {
        String admin = api.adminToken();
        String student = api.registerStudent(uniqueEmail("library-corrected"));
        String library = LIBRARY + "/" + type.slug();
        String title = "Corrected " + uniqueSuffix();
        Long id = api.id(mockMvc.perform(api.jsonPost(library, admin, Map.of("title", title, "hskLevel", 1, "items", items)))
                .andExpect(status().isOk()).andReturn());
        try {
            mockMvc.perform(api.authPost(library + "/" + id + "/publish", admin)).andExpect(status().isOk());
            missEveryItem(type, title, id, student);
            steps.run(edited -> mockMvc.perform(api.jsonPut(library + "/" + id, admin,
                    Map.of("title", title, "hskLevel", 1, "items", edited))).andExpect(status().isOk()), new Revision(student));
        } finally {
            deletePracticeSet(type, id);
        }
    }

    private static Map<String, Object> word(String hanzi, String pinyin, String meaning) {
        return Map.of("hanzi", hanzi, "pinyin", pinyin, "meaning", meaning, "distractors", "山 川");
    }

    private static Map<String, Object> pair(String hanzi, String meaning) {
        return word(hanzi, "pīnyīn", meaning);
    }

    private static Map<String, Object> heard(String prompt, String audio, String right, String wrong) {
        return Map.of("prompt", prompt, "audioText", audio, "correctIndex", 0,
                "options", List.of(Map.of("text", right), Map.of("text", wrong)));
    }

    /** A learner misses every item of a published set, which is then edited; {@code left} is the word or question that waits. */
    private void assertOnlyTheReplacedItemStays(PracticeType type, String left, List<Map<String, Object>> items,
            List<Map<String, Object>> edited) throws Exception {
        withMissedSet(type, items, (edit, revision) -> {
            assertThat(revision.mistakes().required("practice").asInt()).isEqualTo(2);
            edit.save(edited);
            JsonNode waiting = revision.mistakes().requiredAt("/page/items");
            assertThat(waiting).as(type.slug()).hasSize(1);
            assertThat(waiting.get(0).required(type == PracticeType.LISTENING ? "prompt" : "hanzi").asText()).isEqualTo(left);
        });
    }

    private void missEveryItem(PracticeType type, String title, Long id, String student) throws Exception {
        String play = "/api/v1/students/practice/" + type.slug() + "/sets/" + id;
        var items = practiceCatalog.content(practiceSet(type, title)).items();
        if (type == PracticeType.FLASHCARDS) {
            mockMvc.perform(api.jsonPost(play + "/complete", student, Map.of("answers", items.stream()
                            .map(card -> Map.of("itemKey", card.key(), "answer", "STILL_LEARNING")).toList())))
                    .andExpect(status().isOk());
            return;
        }
        for (var item : items) {
            String wrong = type == PracticeType.DRAG_DROP ? "我" : wrongOption(item);
            mockMvc.perform(api.jsonPost(play + "/check", student, Map.of("itemKey", item.key(), "answer", wrong)))
                    .andExpect(jsonPath("$.data.correct").value(false));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = { "archive", "rename", "republish" })
    void aDelayedPracticeAnnouncementUsesTheCurrentTitleAndNeverRepeatsNews(String change) throws Exception {
        var admin = principalFor(ADMIN_EMAIL);
        String learner = uniqueEmail("library-delayed");
        api.registerStudentAccount(learner);
        earnXp(learner, LocalDateTime.now());
        Long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, api.adminToken(),
                        listeningSet("Delayed set " + uniqueSuffix())))
                .andExpect(status().isOk()).andReturn());
        String title = "Corrected set " + uniqueSuffix();
        var set = library.detail(PracticeType.LISTENING, id);
        var edit = new PracticeSetRequest(title, set.stage(), set.hskLevel(), set.items(), null, List.of());
        try {
            withPausedOperation(
                    pause -> withAfterMethod(pointsTransactionRepository, "findActiveLearnerIdsSinceAfter", pause,
                            () -> library.publish(admin, PracticeType.LISTENING, id, null)),
                    () -> {
                        if ("archive".equals(change)) {
                            library.archive(admin, PracticeType.LISTENING, id, null);
                            return;
                        }
                        boolean republish = "republish".equals(change);
                        if (republish) {
                            library.unpublish(admin, PracticeType.LISTENING, id, null);
                        }
                        library.update(admin, PracticeType.LISTENING, id, edit, null);
                        if (republish) {
                            library.publish(admin, PracticeType.LISTENING, id, null);
                            markNewsRead(learner);
                        }
                    });
            if ("archive".equals(change)) {
                assertThat(notificationsOf(learner)).isEmpty();
            } else {
                assertThat(notificationsOf(learner)).singleElement().satisfies(notice -> {
                    assertThat(notice.getMessage()).contains(title);
                    assertThat(notice.getReadAt() != null).isEqualTo("republish".equals(change));
                });
            }
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    /** "New in Practice" goes to the learners who earned XP in the last 30 days, today included. */
    @Test
    void newInPracticeGoesToTheLearnersWhoEarnedXpInTheLast30Days() throws Exception {
        String admin = api.adminToken();
        LocalDateTime firstDay = clock.startOf(clock.today().minusDays(29));
        String recent = uniqueEmail("library-news-recent");
        api.registerStudentAccount(recent);
        earnXp(recent, firstDay.plusHours(1));
        String lapsed = uniqueEmail("library-news-lapsed");
        api.registerStudentAccount(lapsed);
        earnXp(lapsed, firstDay.minusHours(1));
        Long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin,
                        listeningSet("Colours Again " + uniqueSuffix())))
                .andExpect(status().isOk())
                .andReturn());

        String setPath = LISTENING + "/" + id;
        try {
            // A draft put away and fetched back is still new when it goes live.
            mockMvc.perform(api.authPost(setPath + "/archive", admin)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(setPath + "/restore", admin)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(setPath + "/publish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"));

            assertThat(notificationsOf(recent)).hasSize(1);
            assertThat(notificationsOf(lapsed)).isEmpty();

            // Published by mistake and taken back at once: the notice goes, and the real publication is announced.
            mockMvc.perform(api.authPost(setPath + "/unpublish", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(recent)).isEmpty();
            mockMvc.perform(api.authPost(setPath + "/publish", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(recent)).hasSize(1);
            assertThat(notificationsOf(lapsed)).isEmpty();
            // Archiving it at once takes the publication back too, whether it is undone or restored and published.
            for (List<String> way : List.of(List.of("unarchive"), List.of("restore", "publish"))) {
                mockMvc.perform(api.authPost(setPath + "/archive", admin)).andExpect(status().isOk());
                assertThat(notificationsOf(recent)).isEmpty();
                for (String step : way) {
                    mockMvc.perform(api.authPost(setPath + "/" + step, admin)).andExpect(status().isOk());
                }
                assertThat(notificationsOf(recent)).hasSize(1);
            }
            // Whoever has read of it already is not told a second time.
            jdbc.update("update notifications set notification_status = 'READ', read_at = now(6)"
                    + " where target_type = ? and target_id = ?", PracticeType.LISTENING.referenceType(), id);
            mockMvc.perform(api.authPost(setPath + "/unpublish", admin)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(setPath + "/publish", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(recent)).hasSize(1);

            // Unpublished after it was live for a while, the notice stays. Even if all original deliveries are gone,
            // restoring publication does not announce an old set as new.
            jdbc.update("update audit_logs set created_at = created_at - interval 2 hour where target_type = ? and target_id = ?",
                    PracticeType.LISTENING.referenceType(), id);
            mockMvc.perform(api.authPost(setPath + "/unpublish", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(recent)).hasSize(1);
            mockMvc.perform(api.authPost(setPath + "/publish", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(recent)).hasSize(1);

            // An archived set opens no more, so an unread notice goes with it. The Undo of Archive is no news either.
            jdbc.update("update notifications set notification_status = 'UNREAD', read_at = null"
                    + " where target_type = ? and target_id = ?", PracticeType.LISTENING.referenceType(), id);
            mockMvc.perform(api.authPost(setPath + "/archive", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(recent)).isEmpty();
            mockMvc.perform(api.authPost(setPath + "/unarchive", admin))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("PUBLISHED"));
            assertThat(notificationsOf(recent)).isEmpty();
            jdbc.update("delete from notifications where notification_type = 'NEW_PRACTICE_SET' and target_type = ? and target_id = ?",
                    PracticeType.LISTENING.referenceType(), id);
            mockMvc.perform(api.authPost(setPath + "/unpublish", admin)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(setPath + "/publish", admin)).andExpect(status().isOk());
            assertThat(notificationsOf(recent)).isEmpty();
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    /** A listening set of one item, as the admin's form sends it. */
    private static Map<String, Object> listeningSet(String title) {
        return listeningSet(title, false);
    }

    private static Map<String, Object> listeningSet(String title, boolean blue) {
        return Map.of(
                "title", title,
                "stage", "GUIDED",
                "hskLevel", 1,
                "xpReward", 99,
                "items", List.of(Map.of(
                        "prompt", "Which colour did you hear?",
                        "audioText", blue ? "蓝色" : "红色",
                        "options", List.of(Map.of("text", "red"), Map.of("text", "blue")),
                        "correctIndex", blue ? 1 : 0,
                        "explanation", blue ? "蓝 is blue." : "红 is red.")));
    }

    /** Some practice XP, earned at {@code at}. */
    private void earnXp(String email, LocalDateTime at) {
        PointsTransaction earned = new PointsTransaction();
        earned.setStudent(studentProfile(email));
        earned.setPointsDelta(10);
        earned.setReason("Practice");
        earned.setSourceType("TEST_PRACTICE");
        earned.setSourceId(1L);
        earned.setCreatedAt(at);
        pointsTransactionRepository.save(earned);
    }

    @Test
    void anEditKeepsTheItemsOfASetSoARunAndItsMistakesGoOn() throws Exception {
        String admin = api.adminToken();
        String student = api.registerStudent(uniqueEmail("library-edit-student"));
        String title = "Drinks Heard " + uniqueSuffix();
        List<Map<String, Object>> questions = new ArrayList<>(List.of(
                Map.of("prompt", "What does 茶 mean?", "audioText", "茶",
                        "options", List.of(Map.of("text", "tea"), Map.of("text", "rice")), "correctIndex", 0),
                Map.of("prompt", "What does 水 mean?", "audioText", "水",
                        "options", List.of(Map.of("text", "water"), Map.of("text", "milk")), "correctIndex", 0)));
        Map<String, Object> body = new HashMap<>(Map.of("title", title, "hskLevel", 1, "items", questions));
        Long id = api.id(mockMvc.perform(api.jsonPost(LISTENING, admin, body)).andExpect(status().isOk()).andReturn());
        String studentPath = "/api/v1/students/practice/listening/sets/" + id;
        try {
            mockMvc.perform(api.authPost(LISTENING + "/" + id + "/publish", admin)).andExpect(status().isOk());
            JsonNode before = api.data(mockMvc.perform(api.authGet(studentPath, student)).andReturn());
            String firstKey = before.path("items").get(0).path("key").asText();
            mockMvc.perform(api.jsonPost(studentPath + "/check", student, Map.of("itemKey", firstKey, "answer", "rice")))
                    .andExpect(jsonPath("$.data.correct").value(false));

            // A typo fixed while the student is playing: the run goes on, and a second wrong answer is the same mistake.
            questions.set(1, Map.of("prompt", "What does 水 (shuǐ) mean?", "audioText", "水",
                    "options", List.of(Map.of("text", "water"), Map.of("text", "milk")), "correctIndex", 0));
            body.put("title", title + " (fixed)");
            mockMvc.perform(api.jsonPut(LISTENING + "/" + id, admin, body)).andExpect(status().isOk());
            JsonNode after = api.data(mockMvc.perform(api.authGet(studentPath, student)).andReturn());
            assertThat(after.path("items").get(0).path("key").asText()).isEqualTo(firstKey);
            assertThat(after.path("items").get(1).path("key").asText())
                    .isEqualTo(before.path("items").get(1).path("key").asText());
            assertThat(after.path("items").get(1).path("prompt").asText()).isEqualTo("What does 水 (shuǐ) mean?");
            mockMvc.perform(api.jsonPost(studentPath + "/check", student, Map.of("itemKey", firstKey, "answer", "rice")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.correct").value(false));
            mockMvc.perform(api.authGet("/api/v1/students/mistakes", student).param("source", "practice"))
                    .andExpect(jsonPath("$.data.practice").value(1));

            // A shorter set drops its last items only.
            body.put("items", questions.subList(0, 1));
            mockMvc.perform(api.jsonPut(LISTENING + "/" + id, admin, body))
                    .andExpect(jsonPath("$.data.items.length()").value(1));
            mockMvc.perform(api.authGet(studentPath, student))
                    .andExpect(jsonPath("$.data.items.length()").value(1))
                    .andExpect(jsonPath("$.data.items[0].key").value(firstKey));
        } finally {
            deletePracticeSet(PracticeType.LISTENING, id);
        }
    }

    @Test
    void reorderingAndReplacingItemsPreservesOnlyTheSameExerciseAcrossStorageFormats() throws Exception {
        String admin = api.adminToken();
        String student = api.registerStudent(uniqueEmail("reordered-practice"));
        for (PracticeType type : List.of(PracticeType.LISTENING, PracticeType.TYPING, PracticeType.FLASHCARDS,
                PracticeType.MATCHING, PracticeType.DRAG_DROP)) {
            String slug = type.slug();
            String title = "Practice identity " + uniqueSuffix();
            var tea = practiceWord(type, "茶", "chá", "tea");
            var water = practiceWord(type, "水", "shuǐ", "water");
            var rice = practiceWord(type, "米", "mǐ", "rice");
            var milk = practiceWord(type, "奶", "nǎi", "milk");
            var request = new HashMap<>(Map.of("title", title, "hskLevel", 1, "items", List.of(tea, water, rice)));
            String library = LIBRARY + "/" + slug;
            Long id = api.id(mockMvc.perform(api.jsonPost(library, admin, request)).andExpect(status().isOk()).andReturn());
            String editor = library + "/" + id;
            String path = "/api/v1/students/practice/" + slug + "/sets/" + id;
            try {
                // Simulate sets written before JSON items had persistent keys.
                if (type == PracticeType.LISTENING) {
                    jdbc.update("update listening_exercises set question_payload=json_remove(question_payload,"
                            + "'$.questions[0].key','$.questions[1].key','$.questions[2].key') where id=?", id);
                } else if (type == PracticeType.TYPING) {
                    jdbc.update("update typing_exercises set word_payload=json_remove(word_payload,"
                            + "'$.words[0].key','$.words[1].key','$.words[2].key') where id=?", id);
                }
                mockMvc.perform(api.authPost(editor + "/publish", admin)).andExpect(status().isOk());
                JsonNode original = api.data(mockMvc.perform(api.authGet(path, student)).andReturn()).required("items");
                String teaKey = original.get(0).required("key").asText();
                if (type == PracticeType.LISTENING) {
                    mockMvc.perform(api.jsonPost(path + "/check", student, Map.of("itemKey", teaKey, "answer", "other")))
                            .andExpect(jsonPath("$.data.correct").value(false));
                }
                request.put("items", List.of(rice, water));
                mockMvc.perform(api.jsonPut(editor, admin, request)).andExpect(status().isOk());
                request.put("items", List.of(milk, rice, water));
                mockMvc.perform(api.jsonPut(editor, admin, request)).andExpect(status().isOk());
                JsonNode updated = api.data(mockMvc.perform(api.authGet(path, student)).andReturn()).required("items");
                String milkKey = updated.get(0).required("key").asText();
                assertThat(milkKey).as(slug).isNotIn(teaKey, original.get(1).get("key").asText(), original.get(2).get("key").asText());
                assertThat(updated.get(1).get("key")).as(slug).isEqualTo(original.get(2).get("key"));
                assertThat(updated.get(2).get("key")).as(slug).isEqualTo(original.get(1).get("key"));
                if (type == PracticeType.LISTENING) {
                    mockMvc.perform(api.jsonPost(path + "/check", student, Map.of("itemKey", teaKey, "answer", "other")))
                            .andExpect(status().isNotFound());
                    mockMvc.perform(api.jsonPost(path + "/check", student, Map.of("itemKey", milkKey, "answer", "other")))
                            .andExpect(jsonPath("$.data.correct").value(false));
                    mockMvc.perform(api.authGet("/api/v1/students/mistakes", student))
                            .andExpect(jsonPath("$.data.practice").value(2));
                }
            } finally {
                deletePracticeSet(type, id);
            }
        }
    }

    private static Map<String, Object> practiceWord(PracticeType type, String hanzi, String pinyin, String meaning) {
        return switch (type) {
            case LISTENING -> Map.of("audioText", hanzi, "prompt", "Which word?", "correctIndex", 0,
                    "options", List.of(Map.of("text", meaning), Map.of("text", "other")));
            case TYPING -> Map.of("hanzi", hanzi, "meaning", meaning, "pinyin", pinyin, "distractors", "山 川");
            case DRAG_DROP -> Map.of("hanzi", "我 要 " + hanzi, "meaning", "I want " + meaning);
            default -> Map.of("hanzi", hanzi, "pinyin", pinyin, "meaning", meaning);
        };
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "flashcards | Every card needs Chinese and a meaning.",
            "matching   | Every pair needs Chinese and a meaning.",
            "drag-drop  | Every sentence needs at least 2 tiles and a meaning.",
            "typing     | Every word needs Chinese, pinyin and a meaning."
    })
    @Transactional
    void practiceMeaningsMustContainMoreThanPunctuationAndInvisibleControls(String type, String message) throws Exception {
        var rows = List.of(word("我 喝 茶", "wǒ hē chá", "I drink tea"), word("我 喝 水", "wǒ hē shuǐ", "\u200B！？"));
        assertPracticeSetRejected(api.adminToken(), type, Map.of("title", "Drinks", "items", rows), message);
    }

    @Test
    void eachTypeChecksItsOwnItems() throws Exception {
        String admin = api.adminToken();
        assertPracticeSetRejected(admin, "matching",
                Map.of("title", "Pairs", "items", List.of(Map.of("hanzi", "一", "meaning", "one"))),
                "Add at least 2 pairs.");
        assertPracticeSetRejected(admin, "drag-drop",
                Map.of("title", "Sentences", "items", List.of(Map.of("hanzi", "我", "meaning", "I"))),
                "Every sentence needs at least 2 tiles and a meaning.");
        assertPracticeSetRejected(admin, "tracing",
                Map.of("title", "Write 人", "items", List.of(Map.of("hanzi", "人"))),
                "Enter how many strokes the characters have.");
        assertPracticeSetRejected(admin, "tracing",
                Map.of("title", "Too many strokes", "strokeCount", 61, "items", List.of(Map.of("hanzi", "人"))),
                "Strokes must be between 1 and 60.");
        assertPracticeSetRejected(admin, "listening",
                Map.of("title", "Hear it", "items", List.of(
                        Map.of("prompt", "Which?", "options", List.of(Map.of("text", "a"), Map.of("text", "b")),
                                "correctIndex", 0))),
                "Every listening question needs the Chinese that is read aloud.");
        assertPracticeSetRejected(admin, "listening",
                Map.of("title", "Silent", "items", List.of(
                        Map.of("audioText", "\u200B\u2060", "correctIndex", 0,
                                "options", List.of(Map.of("text", "一"), Map.of("text", "二"))))),
                "Every listening question needs the Chinese that is read aloud.");
        // Two answers that read the same would both be graded right.
        assertPracticeSetRejected(admin, "listening",
                Map.of("title", "Same answers", "items", List.of(
                        Map.of("prompt", "Which?", "audioText", "你好", "correctIndex", 1,
                                "options", List.of(Map.of("text", "Hello"), Map.of("text", " hello! "))))),
                "The answers of a question must all be different.");
        assertPracticeSetRejected(admin, "listening",
                Map.of("title", "Empty answer", "items", List.of(
                        Map.of("prompt", "Which?", "audioText", "你好", "correctIndex", 0,
                                "options", List.of(Map.of("text", "！？"), Map.of("text", "hello"))))),
                "Every question needs at least 2 answers with the right one ticked.");
        assertPracticeSetRejected(admin, "tracing",
                Map.of("title", "Two rows", "strokeCount", 8,
                        "items", List.of(Map.of("hanzi", "中"), Map.of("hanzi", "文"))),
                "Put the characters of a tracing set in one row.");
        String tenCharacters = "𠀀　".repeat(9) + "中";
        assertPracticeSetRejected(admin, "tracing",
                Map.of("title", "Long word", "strokeCount", 10, "items", List.of(Map.of("hanzi", tenCharacters + "文"))),
                "A tracing set has at most 10 characters.");
        // A word's strokes per character must add up to its strokes.
        assertPracticeSetRejected(admin, "tracing",
                Map.of("title", "Write 中文", "strokeCount", 8,
                        "characterStrokes", List.of(4, 3), "items", List.of(Map.of("hanzi", "中文"))),
                "Give the strokes of each character, adding up to the total.");
        // A look-alike given twice is one look-alike.
        assertPracticeSetRejected(admin, "typing",
                Map.of("title", "Twice", "items", List.of(
                        Map.of("hanzi", "谢谢", "pinyin", "xièxie", "meaning", "Thank you", "distractors", "写写 写写"))),
                "Every word needs at least 2 look-alike words that are not the answer.");

        long tracingId = api.id(mockMvc.perform(api.jsonPost(LIBRARY + "/tracing", admin, Map.of(
                        "title", "Ten characters " + uniqueSuffix(), "strokeCount", 10,
                        "items", List.of(Map.of("hanzi", tenCharacters)))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].hanzi").value(tenCharacters))
                .andReturn());
        deletePracticeSet(PracticeType.TRACING, tracingId);
    }

    private void assertPracticeSetRejected(
            String admin, String typeSlug, Map<String, Object> body, String expectedMessage) throws Exception {
        mockMvc.perform(api.jsonPost(LIBRARY + "/" + typeSlug, admin, body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(expectedMessage));
    }

    @Test
    void onlyAdminsManageLearningContent() throws Exception {
        String student = api.registerStudent(uniqueEmail("library-other-student"));
        mockMvc.perform(api.authGet(LIBRARY, student)).andExpect(status().isForbidden());
        mockMvc.perform(api.authGet(PATH, student)).andExpect(status().isForbidden());
        mockMvc.perform(api.jsonPost(LIBRARY + "/flashcards", student, Map.of("title", "Mine"))).andExpect(status().isForbidden());
    }

    private void deleteLevelCheckQuestion(Long id) {
        jdbc.update("delete from level_check_options where question_id = ?", id);
        jdbc.update("delete from level_check_questions where id = ?", id);
        jdbc.update("delete from audit_logs where target_type = 'LEVEL_CHECK_QUESTION' and target_id = ?", id);
    }
}
