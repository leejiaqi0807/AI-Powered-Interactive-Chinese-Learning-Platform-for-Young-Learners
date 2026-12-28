package com.example.aichinese.learn;

import static com.example.aichinese.support.ConcurrentTransactions.readCommitted;
import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.lessThan;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.LevelCheckOption;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.LearnUnitRepository;
import com.example.aichinese.service.learn.LearningPathAdminService;
import com.example.aichinese.support.ApiIntegrationTest;
import tools.jackson.databind.JsonNode;

/** Editing the learning path, publishing units and managing the level check bank. */
class AdminLearningContentIntegrationTests extends ApiIntegrationTest {

    private static final String PATH = "/api/v1/admin/learning-path";
    private static final String BANK = PATH + "/level-check-questions";

    @Autowired
    private LearnUnitRepository unitRepository;

    @Autowired
    private LearnLessonCompletionRepository completionRepository;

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
        try {
            // Preview includes the unit being edited, even before it is published.
            jdbc.update("update learn_units set publish_status = 'DRAFT' where id = ?", units.get(9).getId());
            mockMvc.perform(api.authGet(PATH + "/units/" + units.get(9).getId(), admin))
                    .andExpect(jsonPath("$.data.lessons[?(@.kind == 'CHECKPOINT')].minutes").value(contains(10)));
            // Other drafts do not contribute to its preview.
            jdbc.update("update learn_units set publish_status = 'DRAFT' where id = ?", units.get(8).getId());
            mockMvc.perform(api.authGet(PATH + "/units/" + units.get(9).getId(), admin))
                    .andExpect(jsonPath("$.data.lessons[?(@.kind == 'CHECKPOINT')].minutes").value(contains(lessThan(10))));
            jdbc.update("update learn_units set publish_status = 'PUBLISHED' where id = ?", units.get(9).getId());
            mockMvc.perform(api.authGet(PATH + "/units/" + units.get(9).getId(), admin))
                    .andExpect(jsonPath("$.data.lessons[?(@.kind == 'CHECKPOINT')].minutes").value(contains(lessThan(10))));
        } finally {
            restoreUnits();
        }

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
            JsonNode path = api.read("/api/v1/students/learn/path", student);
            assertThat(path.findValuesAsString("title")).contains("Pinyin and tones").doesNotContain("First sentences");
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
                            markOnlyNotificationRead(learner);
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

            markOnlyNotificationRead(learner);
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
        String student = api.registerStudent(uniqueEmail("empty-catalogue"));
        try {
            jdbc.update("update learn_units set publish_status = 'DRAFT'");
            mockMvc.perform(api.authGet("/api/v1/students/home", student)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.firstTime").value(true))
                    .andExpect(jsonPath("$.data.hasPublishedLessons").value(false))
                    .andExpect(jsonPath("$.data.next").doesNotExist());
            mockMvc.perform(api.authGet("/api/v1/students/learn/path", student))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.levels").isEmpty())
                    .andExpect(jsonPath("$.data.nextLesson").doesNotExist());
        } finally {
            restoreUnits();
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
    void aQuestionNeedsAVisiblePrompt() throws Exception {
        String admin = api.adminToken();
        String blank = "\u200B　\u2060";
        mockMvc.perform(api.jsonPost(BANK, admin, publishedQuestion(blank)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Question is required."));
    }

    @Test
    void publishingAnOlderQuestionRechecksItsAnswerLabelsWithoutRewritingThem() throws Exception {
        String admin = api.adminToken();
        var draft = draftQuestion("Choose " + uniqueSuffix());
        long id = api.create(BANK, admin, draft);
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
            mockMvc.perform(api.editCurrent(path, admin, draft)).andExpect(status().isOk());
            mockMvc.perform(api.authPost(path + "/publish", admin)).andExpect(status().isOk());
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void levelCheckQuestionsNeedDifferentAnswersWithExactlyOneRight() throws Exception {
        String admin = api.adminToken();
        Map<String, Object> question = draftQuestion("What does 你好 mean? " + uniqueSuffix());
        Long id = api.id(mockMvc.perform(api.jsonPost(BANK, admin, question))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("DRAFT"))
                .andExpect(jsonPath("$.data.options[0].correct").value(true))
                .andExpect(jsonPath("$.data.correctPercent").doesNotExist())
                .andReturn());
        try {
            question.put("options", List.of(
                    Map.of("text", "Hello", "correct", true),
                    Map.of("text", "Hi", "correct", true)));
            mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, question))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Tick exactly one right answer."));

            for (String duplicate : List.of("\u00a0mā　", "m\u200Bā", "ma\u0304")) {
                question.put("options", List.of(
                        Map.of("text", "mā", "correct", false),
                        Map.of("text", duplicate, "correct", true)));
                mockMvc.perform(api.jsonPut(BANK + "/" + id, admin, question))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.message").value("The answers of a question must all be different."));
            }
            question.put("options", List.of(
                    Map.of("text", "Hello", "correct", false),
                    Map.of("text", "\u200B", "correct", true)));
            mockMvc.perform(api.jsonPost(BANK, admin, question))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Every answer needs text."));
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    /** A draft being written is not audited. Going live, an edit of the live question and going back to a draft are. */
    @Test
    void savingAQuestionWithAnotherStatusPublishesItOrTakesItBack() throws Exception {
        String admin = api.adminToken();
        String prompt = "What does 再见 mean? " + uniqueSuffix();
        Map<String, Object> question = draftQuestion(prompt);
        question.put("hanzi", "再见");
        Long id = api.create(BANK, admin, question);
        String path = BANK + "/" + id;
        try {
            question.put("prompt", prompt + " edited");
            mockMvc.perform(api.editCurrent(path, admin, question)).andExpect(status().isOk());
            assertThat(questionAudit(id)).isEmpty();

            question.put("status", "PUBLISHED");
            mockMvc.perform(api.editCurrent(path, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
            mockMvc.perform(api.authGet(BANK, admin).param("q", prompt))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items[*].status").value(contains("PUBLISHED")));
            question.put("prompt", prompt + " edited live");
            mockMvc.perform(api.editCurrent(path, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
            question.put("status", "DRAFT");
            mockMvc.perform(api.editCurrent(path, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("DRAFT"));
            assertThat(questionAudit(id)).containsExactlyInAnyOrder(
                    "LEVEL_CHECK_QUESTION_PUBLISH", "LEVEL_CHECK_QUESTION_UPDATE", "LEVEL_CHECK_QUESTION_UNPUBLISH");
            // The prompt names the Chinese already.
            assertThat(auditEntriesAbout("LEVEL_CHECK_QUESTION", id)).extracting(AuditLog::getTargetLabel)
                    .containsOnly(prompt + " edited", prompt + " edited live");
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void staleQuestionEditorCannotRestoreAnOldAnswerOrAuditAReplayedSave() throws Exception {
        String admin = api.adminToken();
        String prompt = "Editorial review " + uniqueSuffix();
        var original = publishedQuestion(prompt);
        long id = api.create(BANK, admin, original);
        String path = BANK + "/" + id;
        try {
            String revision = api.read(path, admin).required("revision").asString();
            jdbc.update("update level_check_questions set answered_count = answered_count + 1 where id = ?", id);
            var corrected = new HashMap<>(original);
            corrected.put("options", List.of(Map.of("text", "Yes", "correct", false),
                    Map.of("text", "No", "correct", true)));
            mockMvc.perform(api.jsonPut(path, admin, corrected)).andExpect(status().isConflict());
            mockMvc.perform(api.jsonPut(path, admin, corrected).param("expectedRevision", revision)).andExpect(status().isOk());
            // The first save succeeded but its acknowledgement was lost.
            mockMvc.perform(api.jsonPut(path, admin, corrected).param("expectedRevision", revision)).andExpect(status().isOk());
            var otherDraft = new HashMap<>(original);
            otherDraft.put("prompt", prompt + " revised");
            mockMvc.perform(api.jsonPut(path, admin, otherDraft).param("expectedRevision", revision)).andExpect(status().isConflict());
            JsonNode stored = api.read(path, admin);
            assertThat(stored.at("/options/1/correct").asBoolean()).isTrue();
            assertThat(stored.path("prompt").asString()).isEqualTo(prompt);
            assertThat(stored.path("answeredCount").asInt()).isOne();
            assertThat(stored.path("revision").asString()).isNotBlank().isNotEqualTo(revision);
            assertThat(questionAudit(id)).containsExactlyInAnyOrder("LEVEL_CHECK_QUESTION_PUBLISH", "LEVEL_CHECK_QUESTION_UPDATE");
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void publishingChecksAnswerOnlyEditsButStatisticsDoNotInvalidateUndo() throws Exception {
        String admin = api.adminToken();
        var draft = draftQuestion("Check answer " + uniqueSuffix());
        long id = api.create(BANK, admin, draft);
        String path = BANK + "/" + id;
        try {
            draft.put("options", List.of(Map.of("text", "Yes", "correct", false),
                    Map.of("text", "No", "correct", true)));
            mockMvc.perform(api.authPost(path + "/publish", admin)
                            .param("expectedUpdatedAt", "2000-01-01T00:00:00Z"))
                    .andExpect(status().isConflict());
            // The last editor's clock was ahead. Neither the child edit nor publishing may reuse an older version.
            jdbc.update("update level_check_questions set updated_at = ? where id = ?", LocalDateTime.now().plusDays(1), id);
            String original = api.read(path, admin).required("updatedAt").asString();
            String edited = api.okData(api.editCurrent(path, admin, draft)).required("updatedAt").asString();
            assertThat(Instant.parse(edited)).isAfter(Instant.parse(original));
            mockMvc.perform(api.authPost(path + "/publish", admin).param("expectedUpdatedAt", original))
                    .andExpect(status().isConflict());
            assertThat(questionAudit(id)).isEmpty();
            String published = api.okData(api.authPost(path + "/publish", admin)
                    .param("expectedUpdatedAt", edited))
                    .required("updatedAt").asString();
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

    /** Publish from a row can be undone: the question goes back to a draft, and both steps are audited. */
    @Test
    void aPublishedQuestionGoesBackToADraftWithUndo() throws Exception {
        String admin = api.adminToken();
        Long id = api.create(BANK, admin, draftQuestion("What does 谢谢 mean? " + uniqueSuffix()));
        String questionPath = BANK + "/" + id;

        try {
            mockMvc.perform(api.authPost(questionPath + "/publish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
            mockMvc.perform(api.authPost(questionPath + "/unpublish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.message").value("Question unpublished."))
                    .andExpect(jsonPath("$.data.status").value("DRAFT"))
                    .andExpect(jsonPath("$.data.options[0].text").value("Yes"));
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

    /** The same question as a draft, which the test may change. */
    private static Map<String, Object> draftQuestion(String prompt) {
        Map<String, Object> draft = new HashMap<>(publishedQuestion(prompt));
        draft.put("status", "DRAFT");
        return draft;
    }

    private List<String> questionAudit(Long questionId) {
        return auditEntriesAbout("LEVEL_CHECK_QUESTION", questionId).stream()
                .map(AuditLog::getActionType)
                .toList();
    }

    @Test
    void aSignedOutEditorCannotPublishAQuestion() throws Exception {
        String token = api.adminToken();
        var admin = principalFor(ADMIN_EMAIL);
        long question = api.create(BANK, token, draftQuestion("Draft " + uniqueSuffix()));
        try {
            assertThat(jdbc.update("update refresh_tokens set revoked_at = now(6) where family_id = ?",
                    admin.getSessionId())).isOne();
            assertHttpError(() -> learningPath.publishQuestion(admin, question, null), 401);
            assertThat(learningPath.question(question).status()).isEqualTo(PublishStatus.DRAFT);
            assertThat(questionAudit(question)).isEmpty();
        } finally {
            deleteLevelCheckQuestion(question);
        }
    }

    @Test
    void onlyTheFirstOverlappingRequestPublishesTheSameLevelCheckQuestion() throws Exception {
        String token = api.adminToken();
        var admin = principalFor(ADMIN_EMAIL);
        long id = api.create(BANK, token, draftQuestion("Publish together " + uniqueSuffix()));
        try {
            withRowLock(jdbc, "level_check_questions", readCommitted(transactionManager),
                    () -> assertThat(learningPath.publishQuestion(admin, id, null).status()).isEqualTo(PublishStatus.PUBLISHED),
                    () -> mockMvc.perform(api.authPost(BANK + "/" + id + "/publish", token))
                            .andExpect(status().isBadRequest())
                            .andExpect(jsonPath("$.message").value("This question is already published.")));
            assertThat(questionAudit(id)).containsExactly("LEVEL_CHECK_QUESTION_PUBLISH");
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    @Test
    void theLevelCheckBankListsEasyThenMediumThenHardWithinEachLevel() throws Exception {
        JsonNode rows = api.okData(api.authGet(BANK, api.adminToken()).param("size", "100")).path("items");
        List<String> shown = rows.valueStream()
                .map(row -> row.path("level").asString() + " " + row.path("difficulty").asString())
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
        Map<String, Object> written = draftQuestion(prompt);
        written.put("hanzi", "我 ＿＿ 喝茶。");
        Map<String, Object> spoken = new HashMap<>(publishedQuestion(prompt));
        spoken.put("skill", "LISTENING");
        spoken.put("audioText", "早上好");
        Long writtenId = api.create(BANK, admin, written);
        Long spokenId = api.create(BANK, admin, spoken);
        try {
            JsonNode both = api.okData(api.authGet(BANK, admin).param("q", prompt.toLowerCase(Locale.ROOT)))
                    .path("items");
            assertThat(both.valueStream().map(row -> row.path("hanzi").asString("") + row.path("audioText").asString("")))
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
    void listeningQuestionsNeedAudioBeforePublishing() throws Exception {
        String admin = api.adminToken();
        Map<String, Object> question = draftQuestion("Listen and choose " + uniqueSuffix());
        question.put("skill", "LISTENING");
        Long id = api.create(BANK, admin, question);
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
                    .andExpect(jsonPath("$.data.audioText").doesNotExist());
            // Publishing the saved question checks it as it is saved: it has no audio yet.
            mockMvc.perform(api.authPost(BANK + "/" + id + "/publish", admin))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Every listening question needs the Chinese that is read aloud."));
            question.put("audioText", "  你好  ");
            mockMvc.perform(api.editCurrent(BANK + "/" + id, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"))
                    .andExpect(jsonPath("$.data.audioText").value("你好"));

            // Back to a draft, then published as saved: only the status changes.
            question.put("status", "DRAFT");
            mockMvc.perform(api.editCurrent(BANK + "/" + id, admin, question))
                    .andExpect(jsonPath("$.data.status").value("DRAFT"));
            mockMvc.perform(api.authPost(BANK + "/" + id + "/publish", admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("PUBLISHED"))
                    .andExpect(jsonPath("$.data.audioText").value("你好"))
                    .andExpect(jsonPath("$.data.options[1].text").value("No"));
            mockMvc.perform(api.authPost(BANK + "/" + id + "/publish", admin))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("This question is already published."));
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    /** A student part-way through a level check keeps the answers already given when a question is corrected. */
    @Test
    void aCorrectedQuestionKeepsItsOptionRowsByPosition() throws Exception {
        String admin = api.adminToken();
        Map<String, Object> question = new HashMap<>(publishedQuestion("Correct the answers " + uniqueSuffix()));
        Long id = api.create(BANK, admin, question);
        try {
            List<Long> original = optionIds(id);
            assertThat(original).hasSize(2);
            question.put("options", List.of(Map.of("text", "Yes!", "correct", true), Map.of("text", "No", "correct", false),
                    Map.of("text", "Perhaps", "correct", false)));
            mockMvc.perform(api.editCurrent(BANK + "/" + id, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.options[*].text").value(contains("Yes!", "No", "Perhaps")));
            assertThat(optionIds(id)).hasSize(3).startsWith(original.toArray(Long[]::new));
            question.put("options", List.of(Map.of("text", "Yes", "correct", true), Map.of("text", "Never", "correct", false)));
            mockMvc.perform(api.editCurrent(BANK + "/" + id, admin, question))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.options[*].text").value(contains("Yes", "Never")));
            assertThat(optionIds(id)).isEqualTo(original);
        } finally {
            deleteLevelCheckQuestion(id);
        }
    }

    private List<Long> optionIds(Long questionId) {
        return levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(questionId).stream()
                .map(LevelCheckOption::getId)
                .toList();
    }

    private void deleteLevelCheckQuestion(Long id) {
        jdbc.update("delete from level_check_options where question_id = ?", id);
        jdbc.update("delete from level_check_questions where id = ?", id);
        jdbc.update("delete from audit_logs where target_type = 'LEVEL_CHECK_QUESTION' and target_id = ?", id);
    }
}
