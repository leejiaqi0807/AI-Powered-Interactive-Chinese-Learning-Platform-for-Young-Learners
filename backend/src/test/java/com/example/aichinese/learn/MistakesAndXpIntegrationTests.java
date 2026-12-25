package com.example.aichinese.learn;

import static com.example.aichinese.learn.HintRules.questionHint;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasItem;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.example.aichinese.entity.DailyStreak;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnQuestion;
import com.example.aichinese.entity.PointsTransaction;
import com.example.aichinese.entity.PracticeCompletion;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.LearnQuestionType;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.DailyStreakRepository;
import com.example.aichinese.repository.PointsTransactionRepository;
import com.example.aichinese.repository.PracticeCompletionRepository;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.service.learn.XpService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.fasterxml.jackson.databind.JsonNode;

/** Revision, the daily goal, the streak and the Progress page. */
class MistakesAndXpIntegrationTests extends ApiIntegrationTest {

    private static final String FIRST_LESSON = "The four tones · 声调";

    @Autowired
    private PointsTransactionRepository pointsTransactionRepository;

    @Autowired
    private DailyStreakRepository dailyStreakRepository;

    @Autowired
    private PracticeCompletionRepository practiceCompletionRepository;

    @Autowired
    private LearnClock clock;

    @Test
    void everyWaitingMistakeIsReachableAndReviewRespectsTheSelectedSource() throws Exception {
        String token = api.registerStudent(uniqueEmail("mistake-pages"));
        for (LearnQuestion question : firstLessonQuestions().subList(0, 3)) {
            mockMvc.perform(api.jsonPost(firstLessonCheck(), token, Map.of("questionId", question.getId(), "answer", "wrong")))
                    .andExpect(status().isOk());
        }
        String path = "/api/v1/students/mistakes";
        JsonNode oldest = api.data(mockMvc.perform(api.authGet(path + "?source=learn&page=1&size=2", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.page.page").value(1))
                .andExpect(jsonPath("$.data.page.items.length()").value(1))
                .andExpect(jsonPath("$.data.page.totalItems").value(3)).andReturn()).path("page").path("items").get(0);
        mockMvc.perform(api.authGet(path + "?page=2147483647", token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.page.items").isEmpty()).andExpect(jsonPath("$.data.all").value(3));
        mockMvc.perform(api.authGet(path + "/review?source=LEARN", token))
                .andExpect(jsonPath("$.data.questions[0].id").value(oldest.required("id").asLong()));
        mockMvc.perform(api.authGet(path + "/review?source=PRACTICE", token))
                .andExpect(jsonPath("$.data.questions").isEmpty());
        mockMvc.perform(api.authGet(path + "/review?source=other", token)).andExpect(status().isBadRequest());
        for (String invalid : List.of("", "0", "-1", "1.5", "9223372036854775808", "1&mistakeId=2")) {
            mockMvc.perform(api.authGet(path + "/review?mistakeId=" + invalid, token))
                    .andExpect(status().isBadRequest());
        }
        mockMvc.perform(api.authGet(path + "/review", token)).andExpect(jsonPath("$.data.questions.length()").value(3));
    }

    @Test
    void aFullBatchOfSkippedPriorityMistakesCannotHideTheNextQuestion() throws Exception {
        String email = uniqueEmail("review-rotation");
        String token = api.registerStudent(email);
        Long owner = studentProfile(email).getId();
        for (int i = 0; i < 21; i++) {
            jdbc.update("""
                    insert into learning_mistakes (student_id, item_ref, source_title, mistake_source, answer_kind,
                        prompt, choices, answer, your_answer, wrong_count, sure_wrong, still_learning,
                        created_at, updated_at, last_wrong_at)
                    values (?, ?, 'Greeting', 'PRACTICE', 'CHOICE', '你好', '[{"text":"hello"},{"text":"goodbye"}]',
                        'hello', 'goodbye', 1, ?, false, now(), now(), now())
                    """, owner, "ROTATE#" + i, i < 20);
        }
        Long last = jdbc.queryForObject("select id from learning_mistakes where student_id=? and item_ref='ROTATE#20'",
                Long.class, owner);
        String path = "/api/v1/students/mistakes/review";
        String single = path + "?mistakeId=" + last;
        mockMvc.perform(api.authGet(single, token))
                .andExpect(jsonPath("$.data.questions.length()").value(1))
                .andExpect(jsonPath("$.data.questions[0].options[0].text").value("hello"))
                .andExpect(jsonPath("$.data.questions[0].options[1].text").value("goodbye"))
                .andExpect(jsonPath("$.data.questions[0].id").value(last));
        mockMvc.perform(api.authGet(single + "&source=LEARN", token)).andExpect(jsonPath("$.data.questions").isEmpty());
        mockMvc.perform(api.authGet(single, api.registerStudent(uniqueEmail("other-review"))))
                .andExpect(jsonPath("$.data.questions").isEmpty());
        JsonNode batch = api.data(mockMvc.perform(api.authGet(path, token)).andExpect(status().isOk()).andReturn());
        var skips = batch.required("questions").valueStream()
                .map(q -> Map.of("questionId", q.required("id").asLong(), "expectedWrongCount", 1L)).toList();
        assertThat(skips).hasSize(20).noneMatch(row -> row.get("questionId").equals(last));
        mockMvc.perform(api.jsonPost(path + "/complete", token, Map.of("answers", skips)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.left").value(21))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(0));
        mockMvc.perform(api.authGet(path, token)).andExpect(jsonPath("$.data.questions[0].id").value(last))
                .andExpect(jsonPath("$.data.context[1].wrongCount").value(1))
                .andExpect(jsonPath("$.data.context[1].yourAnswer").value("goodbye"));
        mockMvc.perform(api.jsonPost(path + "/complete", token, Map.of("answers", List.of(
                        Map.of("questionId", last, "answer", "hello", "expectedWrongCount", 1)))))
                .andExpect(jsonPath("$.data.cleared").value(1)).andExpect(jsonPath("$.data.xp.xpEarned").value(10));
        mockMvc.perform(api.authGet(single, token)).andExpect(jsonPath("$.data.questions").isEmpty());
    }

    @Test
    void aStaleReviewCannotOverwriteOrClearANewerMistakeOnTheSameQuestion() throws Exception {
        String token = api.registerStudent(uniqueEmail("mistake-tabs"));
        List<LearnQuestion> questions = firstLessonQuestions().subList(0, 2);
        for (LearnQuestion question : questions) {
            mockMvc.perform(api.jsonPost(firstLessonCheck(), token, Map.of("questionId", question.getId(), "answer", "old")))
                    .andExpect(status().isOk());
        }
        String path = "/api/v1/students/mistakes/review";
        JsonNode run = api.data(mockMvc.perform(api.authGet(path, token)).andExpect(status().isOk()).andReturn());
        long first = run.required("questions").get(0).required("id").asLong();
        long second = run.required("questions").get(1).required("id").asLong();
        var oldAnswer = Map.of("questionId", first, "answer", questions.getFirst().getAnswer(), "expectedWrongCount", 1);
        var otherAnswer = Map.of("questionId", second, "answer", questions.getLast().getAnswer(), "expectedWrongCount", 1);
        mockMvc.perform(api.jsonPost(path + "/check", token, oldAnswer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.correct").value(true));

        mockMvc.perform(api.jsonPost(firstLessonCheck(), token,
                Map.of("questionId", questions.getFirst().getId(), "answer", "more recent")))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(path + "/complete", token, Map.of("answers", List.of(oldAnswer, otherAnswer))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.cleared").value(1))
                .andExpect(jsonPath("$.data.changed").value(1))
                .andExpect(jsonPath("$.data.learnLeft").value(1))
                .andExpect(jsonPath("$.data.practiceLeft").value(0))
                .andExpect(jsonPath("$.data.left").value(1));
        mockMvc.perform(api.jsonPost(path + "/complete", token, Map.of("answers", List.of(
                Map.of("questionId", first, "answer", "outdated", "expectedWrongCount", 1)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.xp.xpEarned").value(0));
        mockMvc.perform(api.jsonPost(path + "/check", token, oldAnswer)).andExpect(status().isConflict());
        var hint = new HashMap<>(questionHint(first, run));
        hint.put("expectedWrongCount", 1);
        mockMvc.perform(api.jsonPost(path + "/hint", token, hint)).andExpect(status().isConflict());
        mockMvc.perform(api.authGet(path, token))
                .andExpect(jsonPath("$.data.context[0].wrongCount").value(2))
                .andExpect(jsonPath("$.data.context[0].yourAnswer").value("more recent"));
    }

    @Test
    void aReviewClearsTheMistakesAnsweredRightAndPaysOnceADay() throws Exception {
        String token = api.registerStudent(uniqueEmail("mistakes-review"));
        List<LearnQuestion> questions = firstLessonQuestions();
        for (LearnQuestion question : questions.subList(0, 3)) {
            mockMvc.perform(api.jsonPost(firstLessonCheck(), token,
                            Map.of("questionId", question.getId(), "answer", "wrong")))
                    .andExpect(jsonPath("$.data.correct").value(false));
        }
        mockMvc.perform(api.authGet("/api/v1/users/me/nav-counts", token))
                .andExpect(jsonPath("$.data.mistakes").value(3));
        mockMvc.perform(api.authGet("/api/v1/students/home", token))
                .andExpect(jsonPath("$.data.firstTime").value(false))
                .andExpect(jsonPath("$.data.today.mistakesWaiting").value(3));

        JsonNode review = api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes/review", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.questions.length()").value(3))
                .andExpect(jsonPath("$.data.context[0].yourAnswer").value("wrong"))
                .andExpect(jsonPath("$.data.context[0].fromLearn").value(true))
                .andReturn());
        assertThat(review.path("questions").toString()).doesNotContain("\"answer\"");

        List<Long> mistakeIds = review.path("questions").valueStream().map(question -> question.path("id").asLong()).toList();
        mockMvc.perform(api.jsonPost("/api/v1/students/mistakes/review/check", token,
                        Map.of("questionId", mistakeIds.get(0), "answer", questions.get(0).getAnswer())))
                .andExpect(jsonPath("$.data.correct").value(true));

        // Two right, one still wrong: two cleared, one left, +10 XP.
        List<Map<String, Object>> answers = List.of(
                Map.of("questionId", mistakeIds.get(0), "answer", questions.get(0).getAnswer()),
                Map.of("questionId", mistakeIds.get(1), "answer", questions.get(1).getAnswer()),
                Map.of("questionId", mistakeIds.get(2), "answer", "still wrong"));
        mockMvc.perform(api.jsonPost("/api/v1/students/mistakes/review/complete", token, Map.of("answers", answers)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.cleared").value(2))
                .andExpect(jsonPath("$.data.left").value(1))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(10));
        // The one still wrong keeps the review's answer as its last one, as the next review says.
        mockMvc.perform(api.authGet("/api/v1/students/mistakes", token))
                .andExpect(jsonPath("$.data.all").value(1))
                .andExpect(jsonPath("$.data.page.items[0].yourAnswer").value("still wrong"));
        mockMvc.perform(api.authGet("/api/v1/students/mistakes/review", token))
                .andExpect(jsonPath("$.data.context[0].yourAnswer").value("still wrong"));

        // A second review the same day still clears, but review XP is paid once a day.
        mockMvc.perform(api.jsonPost("/api/v1/students/mistakes/review/complete", token, Map.of("answers", List.of(
                        Map.of("questionId", mistakeIds.get(2), "answer", questions.get(2).getAnswer())))))
                .andExpect(jsonPath("$.data.cleared").value(1))
                .andExpect(jsonPath("$.data.left").value(0))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(0));
    }

    /**
     * Each signed review has its own allowance for distinct mistakes. A hinted mistake can still be cleared for
     * the usual review XP.
     */
    @Test
    void aReviewGetsHintsForAsManyMistakesAsTheLevelAllowsAndStillClearsWhatIsRight() throws Exception {
        String token = api.registerStudent(uniqueEmail("mistakes-hints"));
        List<LearnQuestion> questions = firstLessonQuestions().subList(0, 3);
        for (LearnQuestion question : questions) {
            mockMvc.perform(api.jsonPost(firstLessonCheck(), token,
                            Map.of("questionId", question.getId(), "answer", "wrong")))
                    .andExpect(status().isOk());
        }
        String hint = "/api/v1/students/mistakes/review/hint";
        try (HintRules rules = HintRules.saved(mockMvc, api)) {
            rules.setHsk1(2);
            JsonNode review = api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes/review", token))
                    .andExpect(status().isOk())
                    .andReturn());
            assertThat(review.path("runStartedAt").asText()).isNotBlank();
            assertThat(review.path("runSignature").asText()).isNotBlank();
            List<Long> mistakeIds = review.path("questions").valueStream().map(question -> question.path("id").asLong()).toList();

            for (Long mistakeId : mistakeIds.subList(0, 2)) {
                mockMvc.perform(api.jsonPost(hint, token, questionHint(mistakeId, review)))
                        .andExpect(status().isOk());
            }
            Map<String, Object> thirdHint = questionHint(mistakeIds.get(2), review);
            mockMvc.perform(api.jsonPost(hint, token, thirdHint))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("There are no hints left in this set."));
            // A mistake that had its hint in this review may ask again.
            mockMvc.perform(api.jsonPost(hint, token, questionHint(mistakeIds.get(0), review)))
                    .andExpect(status().isOk());
            // The review's start moved to another instant is not a run the server signed.
            var moved = HintRules.withLaterStart(thirdHint);
            mockMvc.perform(api.jsonPost(hint, token, moved))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Open the questions again to get a hint."));
            // Another student's mistake gets no hint at all.
            mockMvc.perform(api.jsonPost(hint, api.registerStudent(uniqueEmail("mistakes-hints-other")),
                            thirdHint))
                    .andExpect(status().isNotFound());

            // The review read again is a new run with its own hints.
            JsonNode next = api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes/review", token)).andReturn());
            mockMvc.perform(api.jsonPost(hint, token, questionHint(mistakeIds.get(2), next)))
                    .andExpect(status().isOk());

            // Right answers after hints clear their mistakes and pay the review, as without hints. (The review asks
            // the oldest mistake first: in the order they were made.)
            List<Map<String, Object>> answers = new ArrayList<>();
            for (int index = 0; index < mistakeIds.size(); index++) {
                answers.add(Map.of("questionId", mistakeIds.get(index), "answer", questions.get(index).getAnswer()));
            }
            mockMvc.perform(api.jsonPost("/api/v1/students/mistakes/review/complete", token, Map.of("answers", answers)))
                    .andExpect(jsonPath("$.data.cleared").value(3))
                    .andExpect(jsonPath("$.data.xp.xpEarned").value(10));
        }
    }

    @Test
    void aSkippedFirstReviewAnswerCannotBeReplacedByADuplicateCorrectAnswer() throws Exception {
        String token = api.registerStudent(uniqueEmail("mistakes-first-answer"));
        LearnQuestion question = firstLessonQuestions().get(0);
        mockMvc.perform(api.jsonPost(firstLessonCheck(), token,
                        Map.of("questionId", question.getId(), "answer", "wrong")))
                .andExpect(status().isOk());
        Long mistakeId = api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes", token)).andReturn())
                .path("page").path("items").get(0).path("id").asLong();
        String path = "/api/v1/students/mistakes/review/complete";
        Map<String, Object> correct = Map.of("questionId", mistakeId, "answer", question.getAnswer());
        mockMvc.perform(api.jsonPost(path, token,
                        Map.of("answers", List.of(Map.of("questionId", mistakeId), correct))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.cleared").value(0))
                .andExpect(jsonPath("$.data.left").value(1))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(0));
        // A skipped mistake stays in the mistakes as it was ("Skipped · It stays in your mistakes"): its last answer too.
        mockMvc.perform(api.jsonPost(path, token,
                        Map.of("answers", List.of(Map.of("questionId", mistakeId, "answer", "\u00a0\u202f")))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.cleared").value(0));
        mockMvc.perform(api.authGet("/api/v1/students/mistakes/review", token))
                .andExpect(jsonPath("$.data.context[0].yourAnswer").value("wrong"));
        // A correct answer in a later review still clears the mistake and earns its normal first daily reward.
        mockMvc.perform(api.jsonPost(path, token, Map.of("answers", List.of(correct))))
                .andExpect(jsonPath("$.data.cleared").value(1))
                .andExpect(jsonPath("$.data.xp.xpEarned").value(10));
    }

    /** A built answer reads the same in the Revision tab and the review as in the lesson's verdict. */
    @Test
    void builtAnswersReadInTheMistakesTabAndTheReviewAsTheLessonShowsThem() throws Exception {
        String token = api.registerStudent(uniqueEmail("mistakes-built"));
        LearnQuestion drill = firstLessonQuestions().stream()
                .filter(question -> question.getQuestionKind() == LearnQuestionType.LISTEN_BUILD)
                .findFirst()
                .orElseThrow();
        mockMvc.perform(api.jsonPost(firstLessonCheck(), token,
                        Map.of("questionId", drill.getId(), "answer", "mā mà ma")))
                .andExpect(jsonPath("$.data.correct").value(false))
                .andExpect(jsonPath("$.data.correctAnswer").value("mā mǎ ma"));
        // Syllables keep their spaces, as in the verdict above.
        mockMvc.perform(api.authGet("/api/v1/students/mistakes", token).param("source", "learn"))
                .andExpect(jsonPath("$.data.page.items[0].yourAnswer").value("mā mà ma"))
                .andExpect(jsonPath("$.data.page.items[0].correctAnswer").value("mā mǎ ma"));

        // Chinese tiles close up.
        PracticeActivityContent sentences = practiceSet(PracticeType.DRAG_DROP, "Places on Campus");
        String path = "/api/v1/students/practice/drag-drop/sets/" + sentences.getId();
        String itemKey = api.data(mockMvc.perform(api.authGet(path, token)).andExpect(status().isOk()).andReturn())
                .path("items").get(0).path("key").asText();
        mockMvc.perform(api.jsonPost(path + "/check", token, Map.of("itemKey", itemKey, "answer", "图书馆 去 我")))
                .andExpect(jsonPath("$.data.correct").value(false))
                .andExpect(jsonPath("$.data.correctAnswer").value("我去图书馆"));
        mockMvc.perform(api.authGet("/api/v1/students/mistakes", token).param("source", "practice"))
                .andExpect(jsonPath("$.data.page.items[0].yourAnswer").value("图书馆去我"))
                .andExpect(jsonPath("$.data.page.items[0].correctAnswer").value("我去图书馆"));

        // The review's "you answered … last time" reads the same.
        JsonNode review = api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes/review", token)
                        .param("source", "\u202fall\u00a0"))
                .andExpect(status().isOk())
                .andReturn());
        assertThat(review.path("context").findValuesAsText("yourAnswer"))
                .containsExactlyInAnyOrder("mā mà ma", "图书馆去我");
        JsonNode learn = api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes/review?source=LEARN", token))
                .andExpect(status().isOk()).andReturn());
        var corrected = Map.of("questionId", learn.required("questions").get(0).required("id").asLong(),
                "answer", drill.getAnswer(), "expectedWrongCount", 1);
        mockMvc.perform(api.jsonPost("/api/v1/students/mistakes/review/complete", token,
                        Map.of("answers", List.of(corrected))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.cleared").value(1))
                .andExpect(jsonPath("$.data.learnLeft").value(0))
                .andExpect(jsonPath("$.data.practiceLeft").value(1))
                .andExpect(jsonPath("$.data.left").value(1));
    }

    @Test
    void studentsOnlySeeTheirOwnMistakes() throws Exception {
        String owner = api.registerStudent(uniqueEmail("mistakes-owner"));
        String other = api.registerStudent(uniqueEmail("mistakes-other"));
        LearnQuestion question = firstLessonQuestions().get(0);
        mockMvc.perform(api.jsonPost(firstLessonCheck(), owner,
                        Map.of("questionId", question.getId(), "answer", "wrong")))
                .andExpect(status().isOk());
        Long mistakeId = api.data(mockMvc.perform(api.authGet("/api/v1/students/mistakes", owner)).andReturn())
                .path("page").path("items").get(0).path("id").asLong();

        mockMvc.perform(api.authGet("/api/v1/students/mistakes", other))
                .andExpect(jsonPath("$.data.all").value(0));
        mockMvc.perform(api.jsonPost("/api/v1/students/mistakes/review/check", other,
                        Map.of("questionId", mistakeId, "answer", question.getAnswer())))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.jsonPost("/api/v1/students/mistakes/review/complete", other, Map.of("answers", List.of(
                        Map.of("questionId", mistakeId, "answer", question.getAnswer())))))
                .andExpect(jsonPath("$.data.cleared").value(0));
        mockMvc.perform(api.authGet("/api/v1/students/mistakes", owner))
                .andExpect(jsonPath("$.data.all").value(1));
    }

    @Test
    void theDailyGoalIsTenTwentyOrThirtyAndALowerGoalCanBeReachedAtOnce() throws Exception {
        String token = api.registerStudent(uniqueEmail("daily-goal"));
        mockMvc.perform(api.authGet("/api/v1/students/daily-goal", token))
                .andExpect(jsonPath("$.data.dailyGoalXp").value(20));
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 25)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Daily goal must be 10, 20 or 30 XP."));

        LearnLesson lesson = learnLesson(FIRST_LESSON);
        mockMvc.perform(api.jsonPost("/api/v1/students/learn/lessons/" + lesson.getId() + "/complete", token,
                        Map.of("answers", rightAnswers(lesson))))
                .andExpect(jsonPath("$.data.xp.goalReached").value(false));
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 10)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.dailyGoalXp").value(10))
                .andExpect(jsonPath("$.data.bonusXp").value(5))
                .andExpect(jsonPath("$.data.newBadges").isEmpty());
        mockMvc.perform(api.authGet("/api/v1/students/today", token))
                .andExpect(jsonPath("$.data.dailyGoalXp").value(10))
                .andExpect(jsonPath("$.data.todayXp").value(15))
                .andExpect(jsonPath("$.data.goalReached").value(true))
                .andExpect(jsonPath("$.data.week.length()").value(7))
                .andExpect(jsonPath("$.data.week[6].goalReached").value(true))
                .andExpect(jsonPath("$.data.week[5].goalReached").value(false));
        mockMvc.perform(api.authGet("/api/v1/students/rewards", token))
                .andExpect(jsonPath("$.data.currentStreak").value(1));
        String day = "$.data.calendar.xpByDay['" + clock.today() + "']";
        mockMvc.perform(api.authGet("/api/v1/students/progress/overview", token))
                .andExpect(jsonPath(day + ".LEARN").value(10))
                .andExpect(jsonPath(day + ".DAILY_GOAL").value(5));
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 30)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.bonusXp").value(0));
        mockMvc.perform(api.authGet("/api/v1/students/today", token))
                .andExpect(jsonPath("$.data.goalReached").value(false))
                .andExpect(jsonPath("$.data.week[6].goalReached").value(true));
        mockMvc.perform(api.jsonPost("/api/v1/students/learn/lessons/" + lesson.getId() + "/complete", token,
                        Map.of("answers", rightAnswers(lesson))))
                .andExpect(jsonPath("$.data.xp.goalReached").value(false))
                .andExpect(jsonPath("$.data.xp.bonusXp").value(0))
                .andExpect(jsonPath("$.data.xp.currentStreak").value(1));
        mockMvc.perform(api.authGet("/api/v1/students/daily-goal", api.adminToken()))
                .andExpect(status().isForbidden());
    }

    /** The +5 of a goal lowered to today's XP can pass a rank, which the answer then names. */
    @Test
    void aLowerGoalSaysWhenItsBonusReachesANewRank() throws Exception {
        String email = uniqueEmail("goal-rank");
        String token = api.registerStudent(email);
        LearnLesson lesson = learnLesson(FIRST_LESSON);
        mockMvc.perform(api.jsonPost("/api/v1/students/learn/lessons/" + lesson.getId() + "/complete", token,
                Map.of("answers", rightAnswers(lesson)))).andExpect(status().isOk());
        jdbc.update("update student_profiles set total_points = 97 where id = ?", studentProfile(email).getId());

        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 10)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.bonusXp").value(5))
                .andExpect(jsonPath("$.data.rankUp.rank").value(2));
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 20)))
                .andExpect(jsonPath("$.data.rankUp").doesNotExist());
    }

    @Test
    void reachingTheGoalTheDayAfterExtendsTheStreakAndEarnsStreakExplorer() throws Exception {
        String email = uniqueEmail("streak");
        String token = api.registerStudent(email);
        StudentProfile student = studentProfile(email);
        LocalDate today = clock.today();
        // Goal reached on the two days before today.
        DailyStreak streak = new DailyStreak();
        streak.setStudent(student);
        streak.setCurrentStreak(2);
        streak.setBestStreak(2);
        streak.setLastLearningDate(today.minusDays(1));
        dailyStreakRepository.save(streak);
        for (int daysAgo = 2; daysAgo >= 1; daysAgo--) {
            PointsTransaction goal = new PointsTransaction();
            goal.setStudent(student);
            goal.setSourceType(XpService.SOURCE_DAILY_GOAL);
            goal.setSourceId(today.minusDays(daysAgo).toEpochDay());
            goal.setPointsDelta(5);
            goal.setReason("Daily goal reached");
            goal.setCreatedAt(clock.startOf(today.minusDays(daysAgo)).plusHours(12));
            pointsTransactionRepository.save(goal);
        }
        mockMvc.perform(api.authGet("/api/v1/students/rewards", token))
                .andExpect(jsonPath("$.data.currentStreak").value(2));

        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 10)))
                .andExpect(status().isOk());
        LearnLesson lesson = learnLesson(FIRST_LESSON);
        mockMvc.perform(api.jsonPost("/api/v1/students/learn/lessons/" + lesson.getId() + "/complete", token,
                        Map.of("answers", rightAnswers(lesson))))
                .andExpect(jsonPath("$.data.xp.bonusXp").value(5))
                .andExpect(jsonPath("$.data.xp.currentStreak").value(3))
                .andExpect(jsonPath("$.data.xp.newBadges").value(hasItem("STREAK_EXPLORER")));

        JsonNode progress = api.data(mockMvc.perform(api.authGet("/api/v1/students/progress/overview", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.currentStreak").value(3))
                .andExpect(jsonPath("$.data.bestStreak").value(3))
                // 10 for the lesson and the 5 goal bonus; the two earlier days were written directly.
                .andExpect(jsonPath("$.data.totalXp").value(15))
                .andExpect(jsonPath("$.data.badges.length()").value(8))
                .andExpect(jsonPath("$.data.badges[0].key").value("FIRST_STEPS"))
                .andExpect(jsonPath("$.data.badges[0].earned").value(true))
                .andReturn());
        assertThat(progress.path("calendar").path("goalDays").toString()).contains(today.toString());
        mockMvc.perform(api.authGet("/api/v1/students/rewards", token))
                .andExpect(jsonPath("$.data.currentStreak").value(3));

        // A missed day breaks the current streak but keeps the best.
        DailyStreak stored = dailyStreakRepository.findByStudentId(student.getId()).orElseThrow();
        stored.setLastLearningDate(today.minusDays(2));
        dailyStreakRepository.save(stored);
        mockMvc.perform(api.authGet("/api/v1/students/rewards", token))
                .andExpect(jsonPath("$.data.currentStreak").value(0))
                .andExpect(jsonPath("$.data.bestStreak").value(3));
        mockMvc.perform(api.authGet("/api/v1/students/progress/overview", token))
                .andExpect(jsonPath("$.data.currentStreak").value(0))
                .andExpect(jsonPath("$.data.bestStreak").value(3));
    }

    @Test
    void calendarGroupsOnlyMyXpWithinThePlatformMonthIncludingDaysBelowGoal() throws Exception {
        String email = uniqueEmail("calendar");
        String token = api.registerStudent(email);
        StudentProfile learner = studentProfile(email);
        LocalDate first = clock.today().withDayOfMonth(1);
        LocalDateTime start = clock.startOf(first);
        award(learner, start.minusSeconds(1), "PRACTICE_TRACING", 1, 10);
        award(learner, start, "PRACTICE_FLASHCARDS", 2, 10);
        award(learner, start.plusSeconds(1), "PRACTICE_TYPING", 3, 2);
        award(learner, start.plusSeconds(2), "LESSON_REVIEW#" + first.toEpochDay(), 4, 10);
        award(learner, start.plusSeconds(3), XpService.SOURCE_MISTAKES_REVIEW, first.toEpochDay(), 10);
        award(learner, clock.startOf(first.plusMonths(1)), "PRACTICE_MATCHING", 5, 15);
        String other = api.registerStudent(uniqueEmail("calendar-other"));
        String url = "/api/v1/students/progress/overview";
        JsonNode calendar = api.data(mockMvc.perform(api.authGet(url, token))
                .andExpect(status().isOk()).andReturn()).path("calendar");
        assertThat(calendar.path("goalDays").size()).isZero();
        JsonNode days = calendar.path("xpByDay");
        assertThat(days.size()).isOne();
        JsonNode awards = days.path(first.toString());
        assertThat(awards.path("PRACTICE").asInt()).isEqualTo(12);
        assertThat(awards.path("MISTAKES").asInt()).isEqualTo(10);
        assertThat(awards.path("LESSON_REVIEW").asInt()).isEqualTo(10);
        mockMvc.perform(api.authGet(url, other)).andExpect(jsonPath("$.data.calendar.xpByDay").isEmpty());
        mockMvc.perform(api.authGet(url, api.adminToken())).andExpect(status().isForbidden());
    }

    private void award(StudentProfile student, LocalDateTime at, String source, long id, int xp) {
        PointsTransaction points = new PointsTransaction();
        points.setStudent(student);
        points.setSourceType(source);
        points.setSourceId(id);
        points.setPointsDelta(xp);
        points.setReason("Calendar test");
        points.setCreatedAt(at);
        pointsTransactionRepository.save(points);
    }

    @Test
    void progressOverviewStartsEmptyAndRejectsABadMonth() throws Exception {
        String token = api.registerStudent(uniqueEmail("progress-new"));
        mockMvc.perform(api.authGet("/api/v1/students/progress/overview", token))
                .andExpect(jsonPath("$.data.totalXp").value(0))
                .andExpect(jsonPath("$.data.level").value(1))
                .andExpect(jsonPath("$.data.nextLevelXp").value(100))
                .andExpect(jsonPath("$.data.calendar.previousMonth").doesNotExist())
                .andExpect(jsonPath("$.data.calendar.nextMonth").doesNotExist());
        mockMvc.perform(api.authGet("/api/v1/students/progress/overview", token).param("month", "\u00a02026-05\u00a0"))
                .andExpect(status().isOk());
        mockMvc.perform(api.authGet("/api/v1/students/progress/overview", token).param("month", "May"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void skillsStartAtZeroWithNoWeakestAndComeFromRealCompletions() throws Exception {
        String email = uniqueEmail("skills");
        String token = api.registerStudent(email);
        String skills = "/api/v1/students/progress/skills";
        mockMvc.perform(api.authGet(skills, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.weakest").doesNotExist())
                .andExpect(jsonPath("$.data.skills[0].skill").value("VOCABULARY"))
                .andExpect(jsonPath("$.data.skills[1].skill").value("LISTENING"))
                .andExpect(jsonPath("$.data.skills[2].skill").value("CHARACTERS"))
                .andExpect(jsonPath("$.data.skills[3].skill").value("SENTENCES"))
                .andExpect(jsonPath("$.data.skills[0].percent").value(0))
                .andExpect(jsonPath("$.data.skills[0].weeklyChange").value(0));

        // A Unit 1 lesson counts for Listening: 1 of 6 pronunciation lessons plus 5 listening sets.
        LearnLesson lesson = learnLesson(FIRST_LESSON);
        mockMvc.perform(api.jsonPost("/api/v1/students/learn/lessons/" + lesson.getId() + "/complete", token,
                        Map.of("answers", rightAnswers(lesson))))
                .andExpect(status().isOk());
        mockMvc.perform(api.authGet(skills, token))
                .andExpect(jsonPath("$.data.skills[1].percent").value(9))
                .andExpect(jsonPath("$.data.skills[1].weeklyChange").value(9))
                .andExpect(jsonPath("$.data.nextPractice").value("FLASHCARDS"))
                .andExpect(jsonPath("$.data.weakest").value("VOCABULARY"));

        // The same lesson finished before the last 7 days still counts, but not as this week's change.
        StudentProfile student = studentProfile(email);
        assertThat(jdbc.update("update learn_lesson_completions set first_completed_at = ? where student_id = ? and lesson_id = ?",
                LocalDateTime.now().minusDays(10), student.getId(), lesson.getId())).isOne();
        mockMvc.perform(api.authGet(skills, token))
                .andExpect(jsonPath("$.data.skills[1].percent").value(9))
                .andExpect(jsonPath("$.data.skills[1].weeklyChange").value(0));
        mockMvc.perform(api.authGet(skills, api.adminToken()))
                .andExpect(status().isForbidden());
    }

    @Test
    void skillRecommendationSwitchesToMatchingWhenFlashcardsAreDoneAndThenBackToLearn() throws Exception {
        String email = uniqueEmail("skills-next");
        String token = api.registerStudent(email);
        StudentProfile student = studentProfile(email);
        for (PracticeType type : List.of(PracticeType.FLASHCARDS, PracticeType.LISTENING,
                PracticeType.TRACING, PracticeType.DRAG_DROP)) {
            completeSets(student, type);
        }
        // Make vocabulary the only skill with work left, including the Learn component of that skill.
        jdbc.update("""
                insert into learn_lesson_completions
                    (student_id, lesson_id, attempts, best_accuracy, first_completed_at, last_completed_at, created_at, updated_at)
                select ?, l.id, 1, 100, now(), now(), now(), now()
                from learn_lessons l join learn_units u on u.id = l.unit_id
                where l.lesson_kind = 'LESSON' and u.position <> 4
                """, student.getId());
        String url = "/api/v1/students/progress/skills";
        mockMvc.perform(api.authGet(url, token))
                .andExpect(jsonPath("$.data.weakest").value("VOCABULARY"))
                .andExpect(jsonPath("$.data.nextPractice").value("MATCHING"));
        completeSets(student, PracticeType.MATCHING);
        mockMvc.perform(api.authGet(url, token))
                .andExpect(jsonPath("$.data.weakest").value("VOCABULARY"))
                .andExpect(jsonPath("$.data.nextPractice").doesNotExist());
    }

    private void completeSets(StudentProfile student, PracticeType type) {
        practiceCompletionRepository.saveAll(practiceSets.sets(type, ContentStatus.PUBLISHED).stream()
                .map(set -> practiceRun(student, type, set.getId(), 1, 1, clock.serverNow())).toList());
    }

    @Test
    void practiceProgressUsesTheFirstSuccessfulRunOfEachPublishedSetForThisStudentAndType() throws Exception {
        String email = uniqueEmail("practice-progress");
        String token = api.registerStudent(email);
        StudentProfile student = studentProfile(email);
        String otherEmail = uniqueEmail("practice-progress-other");
        api.registerStudentAccount(otherEmail);
        StudentProfile other = studentProfile(otherEmail);
        List<Long> ids = practiceSets.sets(PracticeType.LISTENING, ContentStatus.PUBLISHED).stream()
                .map(PracticeActivityContent::getId).toList();
        LocalDateTime old = clock.startOf(clock.today().minusDays(10));
        LocalDateTime weekStart = clock.weekStart();
        LocalDateTime now = LocalDateTime.now();

        practiceCompletionRepository.saveAll(List.of(
                // Repeating an already successful set does not make it new progress this week.
                practiceRun(student, PracticeType.LISTENING, ids.get(0), 3, 3, old),
                practiceRun(student, PracticeType.LISTENING, ids.get(0), 3, 3, now),
                practiceRun(student, PracticeType.LISTENING, ids.get(0), 1, 3, now),
                // Earlier failures do not move the first success out of this week; its first instant is included.
                practiceRun(student, PracticeType.LISTENING, ids.get(1), 1, 3, old),
                practiceRun(student, PracticeType.LISTENING, ids.get(1), 3, 3, weekStart),
                practiceRun(student, PracticeType.LISTENING, ids.get(1), 3, 3, now),
                practiceRun(student, PracticeType.LISTENING, ids.get(2), 1, 3, now),
                practiceRun(student, PracticeType.LISTENING, ids.get(3), 0, 0, now),
                // Neither another student, another type with the same numeric id, nor an absent set counts.
                practiceRun(other, PracticeType.LISTENING, ids.get(4), 3, 3, now),
                practiceRun(student, PracticeType.TRACING, ids.get(4), 3, 3, now),
                practiceRun(student, PracticeType.LISTENING, Long.MAX_VALUE, 3, 3, now)));

        String sets = "/api/v1/students/practice/listening/sets";
        mockMvc.perform(api.authGet(sets, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.sets[0].done").value(true))
                .andExpect(jsonPath("$.data.sets[1].done").value(true))
                .andExpect(jsonPath("$.data.sets[2].done").value(false))
                .andExpect(jsonPath("$.data.sets[3].done").value(false))
                .andExpect(jsonPath("$.data.sets[4].done").value(false));
        mockMvc.perform(api.authGet(sets + "/" + ids.get(0), token))
                .andExpect(jsonPath("$.data.done").value(true));
        mockMvc.perform(api.authGet("/api/v1/students/progress/skills", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.skills[1].percent").value(18))
                .andExpect(jsonPath("$.data.skills[1].weeklyChange").value(9));
    }

    private static PracticeCompletion practiceRun(StudentProfile student, PracticeType type, Long id,
            int correct, int items, LocalDateTime at) {
        PracticeCompletion completion = new PracticeCompletion();
        completion.setStudent(student);
        completion.setPracticeType(type);
        completion.setActivityId(id);
        completion.setCorrectCount(correct);
        completion.setItemCount(items);
        completion.setCreatedAt(at);
        return completion;
    }

    /** Where the first lesson checks one answer. */
    private String firstLessonCheck() {
        return "/api/v1/students/learn/lessons/" + learnLesson(FIRST_LESSON).getId() + "/check";
    }

    private List<LearnQuestion> firstLessonQuestions() {
        return learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(learnLesson(FIRST_LESSON).getId());
    }
}
