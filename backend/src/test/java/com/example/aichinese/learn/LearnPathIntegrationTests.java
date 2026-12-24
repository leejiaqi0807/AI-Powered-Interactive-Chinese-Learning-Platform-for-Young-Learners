package com.example.aichinese.learn;

import static com.example.aichinese.learn.HintRules.questionHint;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.dto.learn.StopState;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnQuestion;
import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.LearnUnitRepository;
import com.example.aichinese.service.learn.LearnPathService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.fasterxml.jackson.databind.JsonNode;
/**
 * The Learn path: sequential unlock, server-checked answers, first-completion XP, checkpoint and unit badges, hints
 * held to the level's limit.
 */
class LearnPathIntegrationTests extends ApiIntegrationTest {

    private static final String PATH = "/api/v1/students/learn/path";
    private static final String LESSONS = "/api/v1/students/learn/lessons/";
    private static final String FIRST = "The four tones · 声调";
    private static final String SECOND = "Simple finals · a o e i u ü";

    @Autowired
    private LearnUnitRepository unitRepository;

    @Autowired
    private LearnLessonCompletionRepository completionRepository;

    @Autowired
    private NamedParameterJdbcTemplate namedJdbc;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Test
    void perfectReviewsKeepTheDailyGoalReachableWithoutInflatingPathProgress() throws Exception {
        String email = uniqueEmail("daily-review");
        String token = api.registerStudent(email);
        StudentProfile student = studentProfile(email);
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 30)))
                .andExpect(status().isOk());
        List<LearnLesson> lessons = learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getLessonKind().countsAsLesson()).limit(4).toList();
        LocalDateTime prior = LocalDateTime.now().minusDays(2);
        completionRepository.saveAll(lessons.stream().map(lesson -> completion(student, lesson, prior)).toList());
        String today = "/api/v1/students/today";
        mockMvc.perform(api.authGet(today, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.dailyReview.title").value(FIRST))
                .andExpect(jsonPath("$.data.dailyReview.xp").value(10))
                .andExpect(jsonPath("$.data.dailyReview.dailyLimit").value(3));

        LearnLesson first = lessons.getFirst();
        String finish = LESSONS + first.getId() + "/complete";
        // Each result without review XP says why: a perfect run would still pay it, it is paid, or the day's limit is reached.
        mockMvc.perform(api.jsonPost(finish, token, Map.of("answers", skipAll(rightAnswers(first)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.xp.xpEarned").value(0))
                .andExpect(jsonPath("$.data.dailyReview.outcome").value("OPEN"))
                .andExpect(jsonPath("$.data.dailyReview.xp").value(10));
        String submission = finish + "?operationId=" + UUID.randomUUID();
        for (int i = 0; i < 2; i++) {
            mockMvc.perform(api.jsonPost(submission, token, Map.of("answers", rightAnswers(first))))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.dailyReview.outcome").value("EARNED"))
                    .andExpect(jsonPath("$.data.xp.xpEarned").value(10));
        }
        JsonNode again = complete(token, first);
        assertThat(again.path("xp").path("xpEarned").asInt()).isZero();
        assertThat(again.required("dailyReview").isNull()).isTrue();
        mockMvc.perform(api.authGet(today, token)).andExpect(jsonPath("$.data.dailyReview.title").value(SECOND));
        complete(token, lessons.get(1));
        JsonNode third = complete(token, lessons.get(2)).path("xp");
        assertThat(third.path("goalReached").asBoolean()).isTrue();
        assertThat(third.path("bonusXp").asInt()).isEqualTo(5);
        assertThat(third.path("currentStreak").asInt()).isEqualTo(1);
        JsonNode fourth = complete(token, lessons.get(3));
        assertThat(fourth.path("xp").path("xpEarned").asInt()).isZero();
        assertThat(fourth.at("/dailyReview/outcome").asText()).isEqualTo("LIMIT_REACHED");
        assertThat(fourth.at("/dailyReview/dailyLimit").asInt()).isEqualTo(3);
        mockMvc.perform(api.authGet(today, token)).andExpect(jsonPath("$.data.dailyReview").doesNotExist())
                .andExpect(jsonPath("$.data.todayXp").value(35));
        mockMvc.perform(api.authGet(PATH, token)).andExpect(jsonPath("$.data.completedLessons").value(4));
    }

    @Test
    void replayCannotMoveTheLastCompletionBeforeTheFirst() throws Exception {
        String email = uniqueEmail("lesson-time");
        String token = api.registerStudent(email);
        LearnLesson lesson = learnLesson(FIRST);
        LocalDateTime previous = LocalDateTime.now().plusHours(1).withNano(0);
        var original = completion(studentProfile(email), lesson, previous);
        original.setUpdatedAt(previous);
        completionRepository.save(original);

        assertThat(complete(token, lesson).required("xp").required("xpEarned").asInt()).isZero();
        var replay = completionRepository.findById(original.getId()).orElseThrow();
        assertThat(replay.getAttempts()).isEqualTo(2);
        assertThat(replay.getLastCompletedAt()).isAfterOrEqualTo(previous);
        assertThat(replay.getUpdatedAt()).isAfter(previous);
    }

    @Test
    void aNewStudentStartsAtTheFirstLessonAndDraftUnitsAreHidden() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-new"));
        JsonNode path = api.data(mockMvc.perform(api.authGet(PATH, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.completedLessons").value(0))
                .andExpect(jsonPath("$.data.nextLesson.title").value(FIRST))
                // Unit 1 has 7 lessons (its review included) and an optional bonus chest, which is no lesson.
                .andExpect(jsonPath("$.data.levels[0].units[0].lessonCount").value(7))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons.length()").value(8))
                .andExpect(jsonPath("$.data.levels[0].level").value(1))
                .andExpect(jsonPath("$.data.levels[0].locked").value(false))
                .andExpect(jsonPath("$.data.levels[0].units[0].state").value("ACTIVE"))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[0].state").value("AVAILABLE"))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[0].current").value(true))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[1].state").value("LOCKED"))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[1].unlockAfter").value(FIRST))
                .andExpect(jsonPath("$.data.levels[0].units[1].state").value("LOCKED"))
                .andExpect(jsonPath("$.data.levels[0].units[1].unlockAfterUnit").value(1))
                .andExpect(jsonPath("$.data.levels[0].checkpoint.state").value("LOCKED"))
                .andExpect(jsonPath("$.data.levels[0].checkpoint.questionCount").value(10))
                .andExpect(jsonPath("$.data.levels[0].checkpoint.xpReward").value(50))
                .andExpect(jsonPath("$.data.levels[1].locked").value(true))
                .andReturn());

        List<String> unitTitles = path.findValuesAsText("title");
        assertThat(unitTitles).contains("Pinyin and tones", "Questions and counting", "Time and completed actions", "Comparing")
                .doesNotContain("Actions and experience", "Abilities and reasons");
        int publishedLessons = (int) learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getUnit().getPublishStatus() == PublishStatus.PUBLISHED)
                .filter(lesson -> lesson.getLessonKind() == LearnLessonKind.LESSON
                        || lesson.getLessonKind() == LearnLessonKind.REVIEW)
                .count();
        int pathLessons = 0;
        for (JsonNode level : path.path("levels")) {
            for (JsonNode unit : level.path("units")) {
                pathLessons += unit.path("lessonCount").asInt();
            }
        }
        assertThat(pathLessons).isEqualTo(publishedLessons);
    }

    @Test
    void playerAccessMatchesEveryStopOnTheMapAsTheLearnerProgresses(@Autowired LearnPathService path) throws Exception {
        StudentProfile student = registerLearner("map-access").profile();
        var lessons = learnLessonRepository.findPathInOrder();
        var required = lessons.stream().filter(l -> l.getUnit().getPublishStatus() == PublishStatus.PUBLISHED)
                .filter(l -> l.getUnit().getPathLevel() == 1 && l.getLessonKind() != LearnLessonKind.BONUS).toList();
        var yesterday = LocalDateTime.now().minusDays(1);
        assertPlayerAccess(path, student, lessons);

        LearnLesson done = required.get(1);
        completionRepository.save(completion(student, done, yesterday));
        assertPlayerAccess(path, student, lessons); // A gap before an already completed stop.

        completionRepository.saveAll(required.stream()
                .filter(l -> l.getLessonKind().countsAsLesson() && !l.getId().equals(done.getId()))
                .map(l -> completion(student, l, yesterday)).toList());
        assertPlayerAccess(path, student, lessons); // Only the checkpoint now blocks the next level.

        var gate = required.stream().filter(l -> l.getLessonKind() == LearnLessonKind.CHECKPOINT).findFirst().orElseThrow();
        completionRepository.save(completion(student, gate, yesterday));
        assertPlayerAccess(path, student, lessons);
    }

    @Test
    void aPlacedStudentCanReviewEarlierLevelsButMustEarnTheNextOne(@Autowired LearnPathService path) throws Exception {
        String email = uniqueEmail("hsk3-path");
        String token = api.registerStudent(email);
        StudentProfile student = studentProfile(email);
        var lessons = learnLessonRepository.findPathInOrder();
        var third = lessons.stream().filter(l -> l.getUnit().getPathLevel() == 3).toList();
        var fourth = lessons.stream().filter(l -> l.getUnit().getPathLevel() == 4).findFirst().orElseThrow();
        var gate = third.getLast();
        assertThat(gate.getLessonKind()).isEqualTo(LearnLessonKind.CHECKPOINT);
        mockMvc.perform(api.authGet(LESSONS + third.getFirst().getId(), token)).andExpect(status().isConflict());
        api.startPlan(token, Map.of("reason", "TRAVEL", "goals", List.of("ORDER_FOOD"),
                "pace", "HOURS_1_TO_2", "focus", List.of()),
                Map.of("selfLevel", "ELEMENTARY", "skipped", true));
        assertThat(path.path(student).completedLessons()).isZero();
        assertThat(path.path(student).nextLesson().id()).isEqualTo(third.getFirst().getId());
        assertPlayerAccess(path, student, lessons, 3);

        complete(token, lessons.getFirst());
        assertThat(path.path(student).nextLesson().id()).isEqualTo(third.getFirst().getId());
        mockMvc.perform(api.authGet(LESSONS + third.get(1).getId(), token)).andExpect(status().isConflict());
        mockMvc.perform(api.authGet(LESSONS + gate.getId(), token)).andExpect(status().isConflict());
        for (LearnLesson lesson : third.subList(0, third.size() - 1)) {
            mockMvc.perform(api.authGet(LESSONS + lesson.getId(), token)).andExpect(status().isOk());
            complete(token, lesson);
        }
        assertThat(path.path(student).completedLessons()).isEqualTo(9);
        assertThat(path.path(student).nextLesson()).isNull();
        mockMvc.perform(api.authGet(LESSONS + fourth.getId(), token)).andExpect(status().isConflict());
        assertThat(complete(token, gate).path("passed").asBoolean()).isTrue();
        assertThat(path.path(student).nextLesson().id()).isEqualTo(fourth.getId());
        assertPlayerAccess(path, student, lessons, 3);
    }

    private void assertPlayerAccess(LearnPathService path, StudentProfile student, List<LearnLesson> lessons) {
        assertPlayerAccess(path, student, lessons, 0);
    }

    private void assertPlayerAccess(LearnPathService path, StudentProfile student, List<LearnLesson> lessons, int startLevel) {
        var states = new HashMap<Long, StopState>();
        for (var level : path.path(student).levels()) {
            if (level.checkpoint() != null) states.put(level.checkpoint().id(), level.checkpoint().state());
            level.units().forEach(unit -> unit.lessons().forEach(stop -> states.put(stop.id(), stop.state())));
        }
        for (var lesson : lessons) {
            var access = learnLessonRepository.findLessonAccess(student.getId(), lesson.getId(), startLevel);
            var state = states.get(lesson.getId());
            if (state == null) {
                assertThat(access).isEmpty();
            } else {
                assertThat(access.orElseThrow().locked()).as(lesson.getTitle()).isEqualTo(state == StopState.LOCKED);
            }
        }
    }

    @Test
    void anEarlierGapBlocksNewLessonsWithoutTakingAwayLaterCompletions() throws Exception {
        String email = uniqueEmail("path-gap");
        String token = api.registerStudent(email);
        List<LearnLesson> lessons = learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getLessonKind().countsAsLesson()).limit(3).toList();
        LearnLesson done = lessons.get(1);
        String next = LESSONS + lessons.get(2).getId();
        completionRepository.save(completion(studentProfile(email), done, LocalDateTime.now().minusDays(1)));
        mockMvc.perform(api.authGet(LESSONS + done.getId(), token)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(next, token)).andExpect(status().isConflict());
        mockMvc.perform(api.jsonPost(next + "/complete", token, Map.of("answers", rightAnswers(lessons.get(2)))))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(PATH, token))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[2].unlockAfter").value(FIRST));
        complete(token, lessons.getFirst());
        mockMvc.perform(api.authGet(next, token)).andExpect(status().isOk());
    }

    @Test
    void publishedUnitWithoutLessonsRemainsVisibleAndDoesNotUnlockAnything() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-empty"));
        LearnUnit empty = new LearnUnit();
        empty.setPosition(999);
        empty.setPathLevel(999);
        empty.setHskLevel(1);
        empty.setIconKey("hand");
        empty.setTitle("Empty");
        empty.setTitleZh("空");
        empty.setPublishStatus(PublishStatus.PUBLISHED);
        unitRepository.save(empty);
        try {
            JsonNode levels = api.data(mockMvc.perform(api.authGet(PATH, token))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.nextLesson.title").value(FIRST))
                    .andReturn()).path("levels");
            JsonNode unit = levels.get(levels.size() - 1).path("units").get(0);
            assertThat(unit.path("id").asLong()).isEqualTo(empty.getId());
            assertThat(unit.path("state").asText()).isEqualTo("LOCKED");
            assertThat(unit.required("lessons")).isEmpty();
        } finally {
            unitRepository.delete(empty);
        }
    }

    @Test
    void lessonsSendNoAnswersAndLockedLessonsCannotBeOpened() throws Exception {
        String email = uniqueEmail("path-lock");
        String token = api.registerStudent(email);
        LearnLesson first = learnLesson(FIRST);
        LearnLesson second = learnLesson(SECOND);

        JsonNode lesson = api.data(mockMvc.perform(api.authGet(LESSONS + first.getId(), token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.title").value(FIRST))
                .andReturn());
        assertThat(lesson.path("questions").size()).isBetween(5, 8);
        assertThat(lesson.toString()).doesNotContain("\"answer\"").doesNotContain("explanation");
        // Pronunciation lessons redact pinyin on PINYIN questions and hanzi on listening questions.
        int pinyinCount = 0;
        int listenCount = 0;
        for (JsonNode question : lesson.path("questions")) {
            String type = question.path("type").asText();
            if ("PINYIN".equals(type)) {
                pinyinCount++;
                assertThat(question.path("pinyin").isNull()).isTrue();
                assertThat(question.path("hanzi").asText()).isNotBlank();
            }
            if (type.startsWith("LISTEN")) {
                listenCount++;
                assertThat(question.path("hanzi").isNull()).isTrue();
                assertThat(question.path("audioText").asText()).isNotBlank();
            }
        }
        assertThat(pinyinCount).isPositive();
        assertThat(listenCount).isPositive();

        mockMvc.perform(api.authGet(LESSONS + second.getId(), token))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This lesson is still locked. Finish the lessons before it first."));
        mockMvc.perform(api.jsonPost(LESSONS + second.getId() + "/complete", token,
                        Map.of("answers", rightAnswers(second))))
                .andExpect(status().isConflict());

        // Unlock Unit 2's first vocabulary lesson to verify MEANING questions redact meaning while keeping hanzi.
        StudentProfile student = studentProfile(email);
        LocalDateTime yesterday = LocalDateTime.now().minusDays(1);
        completionRepository.saveAll(unitOneLessons().stream()
                .filter(unitLesson -> unitLesson.getLessonKind() != LearnLessonKind.BONUS)
                .map(unitLesson -> completion(student, unitLesson, yesterday))
                .toList());
        LearnLesson strokes = learnLesson("Strokes and order · 笔画");
        JsonNode vocabLesson = api.data(mockMvc.perform(api.authGet(LESSONS + strokes.getId(), token))
                .andExpect(status().isOk())
                .andReturn());
        assertThat(vocabLesson.toString()).doesNotContain("\"answer\"").doesNotContain("explanation");
        int meaningCount = 0;
        for (JsonNode question : vocabLesson.path("questions")) {
            if ("MEANING".equals(question.path("type").asText())) {
                meaningCount++;
                assertThat(question.path("meaning").isNull()).isTrue();
                assertThat(question.path("hanzi").asText()).isNotBlank();
            }
        }
        assertThat(meaningCount).isPositive();
    }

    @Test
    void checkingAnswersRecordsMistakesAndFinishingUnlocksTheNextLessonOnce() throws Exception {
        String email = uniqueEmail("path-flow");
        String token = api.registerStudent(email);
        LearnLesson first = learnLesson(FIRST);
        LearnQuestion question = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(first.getId()).get(0);
        String lessonPath = LESSONS + first.getId();

        mockMvc.perform(api.jsonPost(lessonPath + "/check", token,
                        Map.of("questionId", question.getId(), "answer", "something else")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.correct").value(false))
                .andExpect(jsonPath("$.data.correctAnswer").value(question.getAnswer()))
                .andExpect(jsonPath("$.data.explanation").isNotEmpty());
        mockMvc.perform(api.jsonPost(lessonPath + "/check", token,
                        Map.of("questionId", question.getId(), "answer", question.getAnswer())))
                .andExpect(jsonPath("$.data.correct").value(true));
        mockMvc.perform(api.authGet("/api/v1/students/mistakes", token))
                .andExpect(jsonPath("$.data.learn").value(1))
                .andExpect(jsonPath("$.data.page.items[0].yourAnswer").value("something else"));
        mockMvc.perform(api.authGet("/api/v1/students/mistakes/review", token))
                .andExpect(jsonPath("$.data.context[0].sourceTitle").value(FIRST));

        List<Map<String, Object>> answers = rightAnswers(first);
        mockMvc.perform(api.jsonPost(lessonPath + "/complete", token, Map.of("answers", answers)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.passed").value(true))
                .andExpect(jsonPath("$.data.accuracy").value(100))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(10))
                .andExpect(jsonPath("$.data.xp.todayXp").value(10))
                .andExpect(jsonPath("$.data.xp.dailyGoalXp").value(20))
                .andExpect(jsonPath("$.data.xp.goalReached").value(false))
                .andExpect(jsonPath("$.data.xp.newBadges[0]").value("FIRST_STEPS"))
                .andExpect(jsonPath("$.data.nextLesson.title").value(SECOND))
                .andExpect(jsonPath("$.data.nextLesson.unlockedNow").value(true));

        // A lesson is finished by going through it: a completion without the questions is refused.
        mockMvc.perform(api.jsonPost(lessonPath + "/complete", token, Map.of("answers", List.of())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Answer or skip every question before you finish the lesson."));
        // A replay is welcome but earns nothing twice; a replay that skips everything still finishes a lesson.
        mockMvc.perform(api.jsonPost(lessonPath + "/complete", token, Map.of("answers", skipAll(answers))))
                .andExpect(jsonPath("$.data.passed").value(true))
                .andExpect(jsonPath("$.data.accuracy").value(0))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(0));

        // The second lesson reaches the default goal of 20 XP: +5 bonus and a streak of one day.
        LearnLesson second = learnLesson(SECOND);
        mockMvc.perform(api.jsonPost(LESSONS + second.getId() + "/complete", token,
                        Map.of("answers", rightAnswers(second))))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(10))
                .andExpect(jsonPath("$.data.xp.bonusXp").value(5))
                .andExpect(jsonPath("$.data.xp.todayXp").value(25))
                .andExpect(jsonPath("$.data.xp.goalReached").value(true))
                .andExpect(jsonPath("$.data.xp.currentStreak").value(1));
        assertThat(studentProfile(email).getTotalPoints()).isEqualTo(25);

        mockMvc.perform(api.authGet(PATH, token))
                .andExpect(jsonPath("$.data.completedLessons").value(2))
                .andExpect(jsonPath("$.data.nextLesson.title").value("Initials 1 · b p m f and more"))
                .andExpect(jsonPath("$.data.levels[0].units[0].completedCount").value(2));
        // Another student's path is untouched.
        String other = api.registerStudent(uniqueEmail("path-other"));
        mockMvc.perform(api.authGet(PATH, other))
                .andExpect(jsonPath("$.data.completedLessons").value(0));
    }

    @Test
    void retryingTheSameWrongLessonAnswerRecordsOneMistakeOccurrence() throws Exception {
        String email = uniqueEmail("answer-receipt");
        String token = api.registerStudent(email);
        LearnLesson first = learnLesson(FIRST);
        LearnQuestion question = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(first.getId()).getFirst();
        String url = LESSONS + first.getId() + "/check";
        String key = UUID.randomUUID().toString();
        var answer = Map.of("questionId", question.getId(), "answer", "wrong");
        for (int i = 0; i < 2; i++) {
            mockMvc.perform(api.jsonPost(url, token, answer).param("operationId", key))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.correct").value(false));
        }
        assertThat(namedJdbc.queryForObject("SELECT wrong_count FROM learning_mistakes WHERE student_id=:id",
                Map.of("id", studentProfile(email).getId()), Integer.class)).isOne();
        mockMvc.perform(api.jsonPost(url, token, Map.of("questionId", question.getId(), "answer", question.getAnswer()))
                        .param("operationId", key))
                .andExpect(status().isConflict());
    }

    @Test
    void retryingLessonCompletionReturnsTheOriginalRewardAndDoesNotRecordAnotherAttempt() throws Exception {
        String email = uniqueEmail("lesson-receipt");
        String token = api.registerStudent(email);
        LearnLesson first = learnLesson(FIRST);
        String url = LESSONS + first.getId() + "/complete";
        var submitted = Map.of("answers", rightAnswers(first));
        String key = UUID.randomUUID().toString();
        JsonNode earned = api.data(mockMvc.perform(api.jsonPost(url, token, submitted).param("operationId", key))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.xp.xpEarned").value(first.getXpReward())).andReturn());
        LearnUnit unit = unitRepository.findById(first.getUnit().getId()).orElseThrow();
        try {
            unit.setPublishStatus(PublishStatus.DRAFT);
            unitRepository.save(unit);
            JsonNode replay = api.data(mockMvc.perform(api.jsonPost(url, token, submitted).param("operationId", key))
                    .andExpect(status().isOk()).andReturn());
            assertThat(replay).isEqualTo(earned);
            mockMvc.perform(api.jsonPost(url, token, submitted).param("operationId", UUID.randomUUID().toString()))
                    .andExpect(status().isNotFound());
        } finally {
            unit.setPublishStatus(PublishStatus.PUBLISHED);
            unitRepository.save(unit);
        }
        assertThat(namedJdbc.queryForObject("SELECT attempts FROM learn_lesson_completions WHERE student_id=:id",
                Map.of("id", studentProfile(email).getId()), Integer.class)).isOne();

        mockMvc.perform(api.jsonPost(url, token, submitted).param("operationId", UUID.randomUUID().toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.xp.xpEarned").value(0));
    }

    @Test
    void retryingMistakeReviewReturnsTheSavedClearedCountAndReward() throws Exception {
        String token = api.registerStudent(uniqueEmail("review-receipt"));
        LearnLesson first = learnLesson(FIRST);
        LearnQuestion question = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(first.getId()).getFirst();
        mockMvc.perform(api.jsonPost(LESSONS + first.getId() + "/check", token,
                        Map.of("questionId", question.getId(), "answer", "wrong"))).andExpect(status().isOk());
        JsonNode review = api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes/review", token))
                .andExpect(status().isOk()).andReturn());
        long mistakeId = review.path("questions").get(0).path("id").asLong();
        var submitted = Map.of("answers", List.of(Map.of("questionId", mistakeId, "answer", question.getAnswer())));
        String url = "/api/v1/students/mistakes/review/complete";
        String key = UUID.randomUUID().toString();
        JsonNode earned = api.data(mockMvc.perform(api.jsonPost(url, token, submitted).param("operationId", key))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.cleared").value(1)).andReturn());
        JsonNode replay = api.data(mockMvc.perform(api.jsonPost(url, token, submitted).param("operationId", key))
                .andExpect(status().isOk()).andReturn());
        assertThat(replay).isEqualTo(earned);
    }

    @Test
    void skippedFirstAnswersStaySkippedWhenTheSubmissionRepeatsQuestions() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-first-answer"));
        LearnLesson first = learnLesson(FIRST);
        List<Map<String, Object>> submitted = skipThenAnswer(rightAnswers(first));
        mockMvc.perform(api.jsonPost(LESSONS + first.getId() + "/complete",
                        token, Map.of("answers", submitted)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accuracy").value(0))
                // Ordinary lessons may still finish at zero accuracy; their existing XP rule is unchanged.
                .andExpect(jsonPath("$.data.passed").value(true))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(10));
    }

    @Test
    void bonusChestsAreOptionalAndFinishingAUnitEarnsUnitChampion() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-unit"));
        List<LearnLesson> unitOne = unitOneLessons();
        List<String> badges = new ArrayList<>();
        for (LearnLesson lesson : unitOne) {
            if (lesson.getLessonKind() == LearnLessonKind.BONUS) {
                continue;
            }
            JsonNode result = complete(token, lesson);
            result.path("xp").path("newBadges").forEach(badge -> badges.add(badge.asText()));
        }
        assertThat(badges).contains("FIRST_STEPS", "LESSON_FINISHER", "UNIT_CHAMPION", "XP_STARTER");
        // Unit 1 is complete at seven lessons even with its bonus chest unopened. The next lesson starts Unit 2.
        mockMvc.perform(api.authGet(PATH, token))
                .andExpect(jsonPath("$.data.levels[0].units[0].state").value("DONE"))
                .andExpect(jsonPath("$.data.levels[0].units[0].completedCount").value(7))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessonCount").value(7))
                .andExpect(jsonPath("$.data.completedLessons").value(7))
                .andExpect(jsonPath("$.data.levels[0].units[1].state").value("ACTIVE"))
                .andExpect(jsonPath("$.data.nextLesson.title").value("Strokes and order · 笔画"))
                .andExpect(jsonPath("$.data.levels[0].units[1].lessonCount").value(5))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[3].position").value(4))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[4].kind").value("BONUS"))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[4].state").value("AVAILABLE"))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[5].title").value("Compound finals · ai ei ao ou"))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[5].position").value(5))
                .andExpect(jsonPath("$.data.levels[0].units[0].lessons[7].position").value(7));
        // Home counts the same lessons as the path: Unit 2 has 5, numbered 1 to 5, its bonus chest aside.
        mockMvc.perform(api.authGet("/api/v1/students/home", token))
                .andExpect(jsonPath("$.data.next.unitNumber").value(2))
                .andExpect(jsonPath("$.data.next.stops.length()").value(5))
                .andExpect(jsonPath("$.data.next.stops[4].position").value(5));
    }

    @Test
    void aBonusChestIsNoLessonForLessonFinisher() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-finisher"));
        List<LearnLesson> unitOne = unitOneLessons();
        // Four lessons and the bonus chest after them: five stops, but four lessons.
        for (LearnLesson lesson : unitOne.subList(0, 5)) {
            assertThat(complete(token, lesson).path("xp").path("newBadges").toString()).doesNotContain("LESSON_FINISHER");
        }
        assertThat(unitOne.get(4).getLessonKind()).isEqualTo(LearnLessonKind.BONUS);
        JsonNode fifth = complete(token, unitOne.get(5));
        assertThat(fifth.path("xp").path("newBadges").toString()).contains("LESSON_FINISHER");
    }

    /**
     * The checkpoint is the gate of Level 1, not part of its last unit: Unit 4 is done, with Unit Champion, once its
     * lessons are, and the checkpoint is then the path's next step until it is passed and opens Level 2.
     */
    @Test
    void aListeningQuestionWhoseAudioDidNotPlayIsLeftOutOfTheScoreAndTheRevisionList() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-unheard"));
        LearnLesson first = learnLesson(FIRST);
        List<LearnQuestion> questions = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(first.getId());
        LearnQuestion spoken = questions.stream().filter(question -> question.getQuestionKind().listens()).findFirst().orElseThrow();
        LearnQuestion written = questions.stream().filter(question -> !question.getQuestionKind().listens()).findFirst().orElseThrow();
        String lessonPath = LESSONS + first.getId();
        for (LearnQuestion question : List.of(spoken, written)) {
            Map<String, Object> skip = new HashMap<>();
            skip.put("questionId", question.getId());
            skip.put("answer", null);
            skip.put("audioFailed", true);
            mockMvc.perform(api.jsonPost(lessonPath + "/check", token, skip))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.correct").value(false));
        }
        // Only a question asked by ear can go unheard: the other skip waits on the Revision list as before.
        mockMvc.perform(api.authGet("/api/v1/students/mistakes", token)).andExpect(jsonPath("$.data.learn").value(1));

        List<Map<String, Object>> answers = questions.stream().map(question -> {
            Map<String, Object> answer = new HashMap<>();
            answer.put("questionId", question.getId());
            boolean unheard = question.getQuestionKind().listens();
            answer.put("answer", unheard ? null : question.getAnswer());
            answer.put("audioFailed", unheard);
            return answer;
        }).toList();
        mockMvc.perform(api.jsonPost(lessonPath + "/complete", token, Map.of("answers", answers)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.passed").value(true))
                .andExpect(jsonPath("$.data.accuracy").value(100));
    }

    @Test
    void theCheckpointMustBePassedToOpenLevelTwo() throws Exception {
        String email = uniqueEmail("path-checkpoint");
        String token = api.registerStudent(email);
        List<LearnLesson> path = learnLessonRepository.findPathInOrder();
        List<LearnLesson> levelOne = path.stream()
                .filter(lesson -> lesson.getUnit().getPathLevel() == 1)
                .filter(lesson -> lesson.getLessonKind() == LearnLessonKind.LESSON
                        || lesson.getLessonKind() == LearnLessonKind.REVIEW)
                .toList();
        // Units 1 to 3 written as done (so no badge yet), then Unit 4 played: its last lesson finishes the unit.
        StudentProfile student = studentProfile(email);
        LocalDateTime yesterday = LocalDateTime.now().minusDays(1);
        completionRepository.saveAll(levelOne.stream().filter(lesson -> lesson.getUnit().getPosition() < 4)
                .map(lesson -> completion(student, lesson, yesterday)).toList());
        List<LearnLesson> unitFour = levelOne.stream().filter(lesson -> lesson.getUnit().getPosition() == 4).toList();
        for (LearnLesson lesson : unitFour.subList(0, unitFour.size() - 1)) {
            assertThat(complete(token, lesson).path("xp").path("newBadges").toString()).doesNotContain("UNIT_CHAMPION");
        }
        JsonNode review = complete(token, unitFour.getLast());
        assertThat(review.path("kind").asText()).isEqualTo("REVIEW");
        assertThat(review.path("xp").path("newBadges").toString()).contains("UNIT_CHAMPION");
        LearnLesson checkpoint = path.stream()
                .filter(lesson -> lesson.getLessonKind() == LearnLessonKind.CHECKPOINT)
                .findFirst()
                .orElseThrow();
        assertThat(review.path("nextLesson").path("title").asText()).isEqualTo(checkpoint.getTitle());
        mockMvc.perform(api.authGet(PATH, token))
                .andExpect(jsonPath("$.data.levels[0].units[3].state").value("DONE"))
                .andExpect(jsonPath("$.data.levels[0].units[3].completedCount").value(unitFour.size()))
                .andExpect(jsonPath("$.data.levels[0].units[3].lessonCount").value(unitFour.size()))
                .andExpect(jsonPath("$.data.levels[0].checkpoint.state").value("AVAILABLE"))
                .andExpect(jsonPath("$.data.completedLessons").value(25))
                // The checkpoint is no lesson: the path's next step is the level's checkpoint, not a next lesson.
                .andExpect(jsonPath("$.data.nextLesson").doesNotExist())
                .andExpect(jsonPath("$.data.levels[1].locked").value(true))
                // Unit 5 waits for the checkpoint, not for Unit 4, which is done.
                .andExpect(jsonPath("$.data.levels[1].units[0].state").value("LOCKED"))
                .andExpect(jsonPath("$.data.levels[1].units[0].unlockAfterUnit").doesNotExist());

        String checkpointPath = LESSONS + checkpoint.getId();
        List<Long> questionIds = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(checkpoint.getId()).stream()
                .map(LearnQuestion::getId).toList();
        assertThat(questionIds).hasSize(10);
        int pointsBefore = studentProfile(email).getTotalPoints();
        String moveQuestions = "update learn_questions set lesson_id = :lesson where id in (:questions)";
        namedJdbc.update(moveQuestions, Map.of("lesson", unitFour.getLast().getId(), "questions", questionIds));
        try {
            mockMvc.perform(api.authGet(checkpointPath, token))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.message").value("This lesson has no questions yet."));
            mockMvc.perform(api.jsonPost(checkpointPath + "/complete", token, Map.of("answers", List.of())))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.message").value("This lesson has no questions yet."));
            assertThat(namedJdbc.queryForObject("""
                    select count(*) from learn_lesson_completions where student_id = :student and lesson_id = :lesson
                    """, Map.of("student", student.getId(), "lesson", checkpoint.getId()), Integer.class)).isZero();
            assertThat(studentProfile(email).getTotalPoints()).isEqualTo(pointsBefore);
        } finally {
            namedJdbc.update(moveQuestions, Map.of("lesson", checkpoint.getId(), "questions", questionIds));
        }
        JsonNode run = api.data(mockMvc.perform(api.authGet(checkpointPath, token))
                .andExpect(jsonPath("$.data.passPercent").value(70))
                .andExpect(jsonPath("$.data.questions.length()").value(10))
                .andReturn());
        LearnQuestion firstQuestion = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(checkpoint.getId()).get(0);
        mockMvc.perform(api.jsonPost(checkpointPath + "/hint", token, questionHint(firstQuestion.getId(), run)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Checkpoints have no hints."));
        List<Map<String, Object>> checkpointAnswers = rightAnswers(checkpoint);
        mockMvc.perform(api.jsonPost(checkpointPath + "/complete", token, Map.of("answers", skipAll(checkpointAnswers))))
                .andExpect(jsonPath("$.data.passed").value(false))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(0))
                .andExpect(jsonPath("$.data.nextLesson").doesNotExist());
        mockMvc.perform(api.authGet(PATH, token))
                .andExpect(jsonPath("$.data.levels[1].locked").value(true));

        List<Map<String, Object>> repeated = skipThenAnswer(checkpointAnswers);
        mockMvc.perform(api.jsonPost(checkpointPath + "/complete", token, Map.of("answers", repeated)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accuracy").value(0))
                .andExpect(jsonPath("$.data.passed").value(false))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(0));
        mockMvc.perform(api.authGet(PATH, token))
                .andExpect(jsonPath("$.data.levels[1].locked").value(true));

        mockMvc.perform(api.jsonPost(checkpointPath + "/complete", token, Map.of("answers", checkpointAnswers)))
                .andExpect(jsonPath("$.data.passed").value(true))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(50))
                .andExpect(jsonPath("$.data.xp.newBadges").isEmpty())
                .andExpect(jsonPath("$.data.nextLesson.title").value("Yesterday and today · 昨天"));
        mockMvc.perform(api.authGet(PATH, token))
                .andExpect(jsonPath("$.data.levels[0].checkpoint.state").value("DONE"))
                .andExpect(jsonPath("$.data.levels[1].locked").value(false));
    }

    /** A database seeded before the migrations gets the same units and titles for its checkpoints from them. */
    @Test
    void theMigrationsNameTheUnitsAndCheckpointsAsTheSeederDoes() throws Exception {
        String script = new ClassPathResource("db/migration/V12__checkpoint_question_unit.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        String backfill = script.substring(script.indexOf("UPDATE learn_questions"), script.lastIndexOf(';'));
        String rename = new ClassPathResource("db/migration/V13__consistent_texts.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        String units = "select id, source_unit_id from learn_questions where source_unit_id is not null order by id";
        String titles = "select id, title from learn_lessons where lesson_kind = 'CHECKPOINT' order by id";
        new TransactionTemplate(transactionManager).executeWithoutResult(transaction -> {
            List<Map<String, Object>> seeded = jdbc.queryForList(units);
            assertThat(seeded).hasSize(20);
            List<Map<String, Object>> named = jdbc.queryForList(titles);
            assertThat(jdbc.update("update learn_lessons set title = replace(title, 'HSK', 'Level')"
                    + " where lesson_kind = 'CHECKPOINT'")).isEqualTo(2);
            jdbc.update("update learn_questions set source_unit_id = null");
            jdbc.update(backfill);
            assertThat(jdbc.queryForList(units)).isEqualTo(seeded);
            jdbc.update("insert into notifications (user_id, title, message, notification_type, notification_status,"
                    + " created_at, updated_at) select min(id), 'Daily goal reminder',"
                    + " 'You''re 10 XP away from today''s goal.', 'DAILY_GOAL_REMINDER', 'UNREAD', now(6), now(6) from users");
            List<String> updates = Arrays.stream(rename.split(";")).filter(part -> part.contains("UPDATE"))
                    .map(part -> part.substring(part.indexOf("UPDATE"))).toList();
            assertThat(updates).hasSize(3).allSatisfy(jdbc::update);
            assertThat(jdbc.queryForList(titles)).isEqualTo(named);
            assertThat(jdbc.queryForList("select message from notifications where notification_type = 'DAILY_GOAL_REMINDER'",
                    String.class)).contains("You're 10 XP away from your daily goal.").noneMatch(text -> text.contains("today"));
            transaction.setRollbackOnly();
        });
    }

    /** With Unit 9 taken off the path, the Level 3 checkpoint asks only about Unit 10, so it can be passed on that alone. */
    @Test
    void aCheckpointAsksNothingAboutAUnitTakenOffThePath() throws Exception {
        String email = uniqueEmail("path-checkpoint-unit");
        String token = api.registerStudent(email);
        List<LearnLesson> path = learnLessonRepository.findPathInOrder();
        LearnLesson checkpoint = path.stream()
                .filter(lesson -> lesson.getLessonKind() == LearnLessonKind.CHECKPOINT && lesson.getUnit().getPathLevel() == 3)
                .findFirst().orElseThrow();
        StudentProfile student = studentProfile(email);
        LocalDateTime yesterday = LocalDateTime.now().minusDays(1);
        completionRepository.saveAll(path.stream()
                .filter(lesson -> lesson.getUnit().getPosition() <= 10 && lesson.getUnit().getPosition() != 9)
                .filter(lesson -> !lesson.getId().equals(checkpoint.getId()))
                .map(lesson -> completion(student, lesson, yesterday)).toList());
        String count = "$.data.levels[2].checkpoint.questionCount";
        mockMvc.perform(api.authGet(PATH, token)).andExpect(jsonPath(count).value(10));

        String publish = "update learn_units set publish_status = :status where position = 9";
        namedJdbc.update(publish, Map.of("status", "DRAFT"));
        try {
            mockMvc.perform(api.authGet(PATH, token))
                    .andExpect(jsonPath("$.data.levels[2].checkpoint.state").value("AVAILABLE"))
                    .andExpect(jsonPath(count).value(6));
            List<Long> asked = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(checkpoint.getId()).stream()
                    .filter(question -> question.getSourceUnit().getPosition() == 10).map(LearnQuestion::getId).toList();
            JsonNode run = api.data(mockMvc.perform(api.authGet(LESSONS + checkpoint.getId(), token))
                    .andExpect(status().isOk()).andReturn());
            assertThat(run.path("questions")).extracting(question -> question.path("id").asLong())
                    .containsExactlyElementsOf(asked);
            // Three of the six right is not enough; five are.
            List<Map<String, Object>> right = rightAnswers(checkpoint).stream()
                    .filter(answer -> asked.contains(((Number) answer.get("questionId")).longValue())).toList();
            for (int correct : List.of(3, 5)) {
                List<Map<String, Object>> answers = new ArrayList<>(right.subList(0, correct));
                answers.addAll(skipAll(right.subList(correct, right.size())));
                mockMvc.perform(api.jsonPost(LESSONS + checkpoint.getId() + "/complete", token, Map.of("answers", answers)))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.passed").value(correct == 5));
            }
        } finally {
            namedJdbc.update(publish, Map.of("status", "PUBLISHED"));
        }
        mockMvc.perform(api.authGet(PATH, token)).andExpect(jsonPath(count).value(10));
    }

    /** The unit that stores a level's checkpoint can leave the path. The gate to the next level stays. */
    @Test
    void aLevelKeepsItsCheckpointWhenItsLastUnitIsTakenOffThePath(@Autowired LearnPathService path) throws Exception {
        String email = uniqueEmail("path-gate");
        String token = api.registerStudent(email);
        StudentProfile student = studentProfile(email);
        List<LearnLesson> lessons = learnLessonRepository.findPathInOrder();
        LearnLesson gate = lessons.stream().filter(lesson -> lesson.getLessonKind() == LearnLessonKind.CHECKPOINT)
                .findFirst().orElseThrow();
        LearnLesson next = lessons.stream().filter(lesson -> lesson.getUnit().getPathLevel() == 2).findFirst().orElseThrow();
        LocalDateTime yesterday = LocalDateTime.now().minusDays(1);
        List<LearnLesson> before = lessons.stream().filter(lesson -> lesson.getUnit().getPosition() <= 3).toList();
        completionRepository.saveAll(before.subList(0, before.size() - 1).stream()
                .map(lesson -> completion(student, lesson, yesterday)).toList());

        String publish = "update learn_units set publish_status = :status where position = 4";
        namedJdbc.update(publish, Map.of("status", "DRAFT"));
        try {
            mockMvc.perform(api.authGet(PATH, token))
                    .andExpect(jsonPath("$.data.levels[0].units.length()").value(3))
                    .andExpect(jsonPath("$.data.levels[0].checkpoint.state").value("LOCKED"))
                    .andExpect(jsonPath("$.data.levels[0].checkpoint.unlockAfterUnit").value(3));
            assertPlayerAccess(path, student, lessons);

            complete(token, before.getLast());
            mockMvc.perform(api.authGet(PATH, token))
                    .andExpect(jsonPath("$.data.nextLesson").doesNotExist())
                    .andExpect(jsonPath("$.data.levels[0].checkpoint.state").value("AVAILABLE"))
                    .andExpect(jsonPath("$.data.levels[0].checkpoint.questionCount").value(8));
            mockMvc.perform(api.authGet(LESSONS + next.getId(), token)).andExpect(status().isConflict());
            mockMvc.perform(api.authGet("/api/v1/students/home", token))
                    .andExpect(jsonPath("$.data.next.kind").value("CHECKPOINT"))
                    .andExpect(jsonPath("$.data.next.lessonId").value(gate.getId()));
            assertPlayerAccess(path, student, lessons);

            JsonNode passed = complete(token, gate);
            assertThat(passed.path("passed").asBoolean()).isTrue();
            assertThat(passed.path("nextLesson").path("title").asText()).isEqualTo(next.getTitle());
            assertPlayerAccess(path, student, lessons);
        } finally {
            namedJdbc.update(publish, Map.of("status", "PUBLISHED"));
        }
    }

    /** Unit 7 joins the path after Level 3 was finished: its checkpoint names the unit that now comes first. */
    @Test
    void aCheckpointNamesTheUnitOfAnEarlierLevelThatBlocksIt() throws Exception {
        String email = uniqueEmail("path-late-unit");
        String token = api.registerStudent(email);
        StudentProfile student = studentProfile(email);
        LocalDateTime yesterday = LocalDateTime.now().minusDays(1);
        completionRepository.saveAll(learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getUnit().getPosition() <= 10 && lesson.getUnit().getPosition() != 7
                        && !(lesson.getUnit().getPosition() == 10 && lesson.getLessonKind() == LearnLessonKind.CHECKPOINT))
                .map(lesson -> completion(student, lesson, yesterday)).toList());
        String gate = "$.data.levels[2].checkpoint.";
        mockMvc.perform(api.authGet(PATH, token)).andExpect(jsonPath(gate + "state").value("AVAILABLE"));
        String publish = "update learn_units set publish_status = :status where position = 7";
        namedJdbc.update(publish, Map.of("status", "PUBLISHED"));
        try {
            mockMvc.perform(api.authGet(PATH, token))
                    .andExpect(jsonPath(gate + "state").value("LOCKED"))
                    .andExpect(jsonPath(gate + "unlockAfterUnit").value(7));
        } finally {
            namedJdbc.update(publish, Map.of("status", "DRAFT"));
        }
    }

    /**
     * Each signed lesson run has its own allowance. Repeating a hint is free, and a request with a changed start,
     * a missing signature or another learner's signature is rejected. Hints preserve the usual grading and XP.
     */
    @Test
    void aLessonGetsHintsForAsManyQuestionsAsItsLevelAllowsAndReadingItAgainStartsANewRun() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-hints"));
        LearnLesson first = learnLesson(FIRST);
        List<LearnQuestion> questions = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(first.getId());
        String lessonPath = LESSONS + first.getId();
        try (HintRules rules = HintRules.saved(mockMvc, api)) {
            rules.setHsk1(2);
            JsonNode run = api.data(mockMvc.perform(api.authGet(lessonPath, token)).andExpect(status().isOk()).andReturn());
            assertThat(run.path("runStartedAt").asText()).isNotBlank();
            assertThat(run.path("runSignature").asText()).isNotBlank();

            // Two questions with a hint use the run's two hints.
            for (LearnQuestion question : questions.subList(0, 2)) {
                mockMvc.perform(api.jsonPost(lessonPath + "/hint", token, questionHint(question.getId(), run)))
                        .andExpect(status().isOk());
            }
            mockMvc.perform(api.jsonPost(lessonPath + "/hint", token, questionHint(questions.get(2).getId(), run)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("There are no hints left in this set."));
            // A question that had its hint in this run may ask again and gets the same hint.
            mockMvc.perform(api.jsonPost(lessonPath + "/hint", token, questionHint(questions.get(1).getId(), run)))
                    .andExpect(status().isOk());
            // A run starting at another instant is not one the server signed.
            var moved = HintRules.withLaterStart(questionHint(questions.get(2).getId(), run));
            mockMvc.perform(api.jsonPost(lessonPath + "/hint", token, moved))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Open the questions again to get a hint."));
            // A hint request names its run, with the server's signature.
            mockMvc.perform(api.jsonPost(lessonPath + "/hint", token,
                            Map.of("questionId", questions.get(2).getId(),
                                    "runStartedAt", run.path("runStartedAt").asText())))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Open the questions again to get a hint."));
            mockMvc.perform(api.jsonPost(lessonPath + "/hint", token,
                            Map.of("questionId", questions.get(2).getId())))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Open the questions again to get a hint."));
            // Another student's run of the same lesson is not this student's.
            String other = api.registerStudent(uniqueEmail("path-hints-other"));
            mockMvc.perform(api.jsonPost(lessonPath + "/hint", other, questionHint(questions.get(2).getId(), run)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Open the questions again to get a hint."));

            // The lesson read again is a new run with its own hints.
            JsonNode next = api.data(mockMvc.perform(api.authGet(lessonPath, token)).andReturn());
            mockMvc.perform(api.jsonPost(lessonPath + "/hint", token, questionHint(questions.get(2).getId(), next)))
                    .andExpect(status().isOk());
            // Right answers after hints are graded right and earn the lesson's XP as without them.
            mockMvc.perform(api.jsonPost(lessonPath + "/check", token,
                            Map.of("questionId", questions.get(0).getId(), "answer", questions.get(0).getAnswer())))
                    .andExpect(jsonPath("$.data.correct").value(true));
            mockMvc.perform(api.jsonPost(lessonPath + "/complete", token, Map.of("answers", rightAnswers(first))))
                    .andExpect(jsonPath("$.data.accuracy").value(100))
                    .andExpect(jsonPath("$.data.xp.xpEarned").value(10));
        }
    }

    @Test
    void theGuidebookListsKeyPhrasesAndTips() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-guide"));
        LearnUnit unit = unitRepository.findAllByOrderByPositionAsc().get(0);
        mockMvc.perform(api.authGet("/api/v1/students/learn/units/" + unit.getId() + "/guidebook", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.phrases[0].hanzi").value("妈"))
                .andExpect(jsonPath("$.data.phrases.length()").value(5))
                .andExpect(jsonPath("$.data.tips.length()").value(4));
    }

    @Test
    void aPronunciationLessonAsksOnlyForThePinyinAndWhatYouHear() throws Exception {
        String token = api.registerStudent(uniqueEmail("path-sounds"));
        LearnLesson initials = learnLesson("Initials 1 · b p m f and more");
        for (LearnLesson done : List.of(learnLesson(FIRST), learnLesson(SECOND))) {
            complete(token, done);
        }
        JsonNode lesson = api.data(mockMvc.perform(api.authGet(LESSONS + initials.getId(), token))
                .andExpect(status().isOk())
                .andReturn());
        JsonNode sample = lesson.path("questions").get(0);
        assertThat(sample.path("type").asText()).isEqualTo("PINYIN");
        assertThat(sample.path("hanzi").asText()).isEqualTo("爸");
        assertThat(sample.path("options").findValuesAsText("text")).containsExactly("bà", "pà", "mà");
        assertThat(lesson.path("questions").findValuesAsText("type"))
                .containsOnly("PINYIN", "LISTEN_CHOOSE", "LISTEN_BUILD");

        JsonNode drill = lesson.path("questions").get(1);
        assertThat(drill.path("type").asText()).isEqualTo("LISTEN_BUILD");
        assertThat(drill.required("tiles")).extracting(JsonNode::asText)
                .containsExactlyInAnyOrder("mā", "pà", "dú", "hē", "bà", "tū", "gē");
        mockMvc.perform(api.jsonPost(LESSONS + initials.getId() + "/check", token,
                        Map.of("questionId", drill.path("id").asLong(), "answer", "mā bà dú hē")))
                .andExpect(jsonPath("$.data.correct").value(false))
                .andExpect(jsonPath("$.data.correctAnswer").value("mā pà dú hē"))
                .andExpect(jsonPath("$.data.explanation").value(containsString("puff of air")));
    }

    @Test
    void onlyStudentsUseTheLearnPath() throws Exception {
        mockMvc.perform(api.authGet(PATH, api.adminToken())).andExpect(status().isForbidden());
    }

    private List<LearnLesson> unitOneLessons() {
        return learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getUnit().getPosition() == 1)
                .toList();
    }

    private JsonNode complete(String token, LearnLesson lesson) throws Exception {
        return api.data(mockMvc.perform(api.jsonPost(LESSONS + lesson.getId() + "/complete",
                        token, Map.of("answers", rightAnswers(lesson))))
                .andExpect(status().isOk())
                .andReturn());
    }

    /** Every question of the lesson skipped, as the player sends a "Skip" (an entry without an answer). */
    private static List<Map<String, Object>> skipAll(List<Map<String, Object>> answers) {
        return answers.stream()
                .map(answer -> Map.of("questionId", answer.get("questionId")))
                .toList();
    }

    private static List<Map<String, Object>> skipThenAnswer(List<Map<String, Object>> answers) {
        List<Map<String, Object>> submitted = new ArrayList<>();
        for (Map<String, Object> answer : answers) {
            submitted.add(Map.of("questionId", answer.get("questionId")));
            submitted.add(answer);
        }
        return submitted;
    }
}
