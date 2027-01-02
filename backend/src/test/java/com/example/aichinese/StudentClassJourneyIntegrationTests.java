package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.example.aichinese.dto.classes.ClassRequests.ChosenPair;
import com.example.aichinese.repository.QuizAttemptAnswerRepository;
import com.example.aichinese.repository.QuizAttemptRepository;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.LearningApiTestClient.PublishedClass;
import tools.jackson.databind.JsonNode;

/**
 * A learner's way through a class the admins made: the catalogue, joining (lessons stay closed until then) and
 * leaving, lesson activities checked on the server, the lesson quiz with saved answers, hints, leaving it midway and the
 * result, the progress that follows (completed, class percent), and an archived class kept read-only. Classes never
 * give XP.
 */
class StudentClassJourneyIntegrationTests extends ApiIntegrationTest {

    private static final String STUDENT = "/api/v1/students/classes";
    private static final String ARCHIVED_READ_ONLY = "This class is archived. You can still open its lessons and your results.";

    @Autowired
    private QuizAttemptRepository attemptRepository;

    @Autowired
    private QuizAttemptAnswerRepository answerRepository;

    @Test
    void aWeightedTieUsesTheSameBestAttemptInTheLessonAndEveryReview() throws Exception {
        var course = api.publishedClass(api.adminToken(), "Weighted retakes " + uniqueSuffix());
        String token = api.registerStudent(uniqueEmail("weighted-tie"));
        // Missing the ten-point first question costs as much as missing two five-point questions.
        jdbc.update("update quiz_questions set points = 10 where quiz_id = ? and sort_order = 1", course.quizId());
        var first = api.submitQuiz(token, course.quizId(), false, "hǎo");
        assertThat(first.required("correctCount").asInt()).isEqualTo(4);
        assertThat(first.required("percent").asInt()).isEqualTo(66);

        long second = api.answerQuiz(token, course.quizId(), true, "other");
        var thirdQuestion = api.startQuiz(token, course.quizId()).required("questions").get(2);
        mockMvc.perform(api.saveAnswer(token, second, option(thirdQuestion, 1))).andExpect(status().isOk());
        mockMvc.perform(api.authPost(STUDENT + "/quiz-attempts/" + second + "/submit", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.correctCount").value(3))
                .andExpect(jsonPath("$.data.percent").value(66));
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + course.lessonId(), token))
                .andExpect(jsonPath("$.data.quiz.bestAttemptId").value(second));
        mockMvc.perform(api.authGet(STUDENT + "/quiz-attempts/" + first.required("attemptId").asLong(), token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.correctCount").value(4))
                .andExpect(jsonPath("$.data.bestPercent").value(66))
                .andExpect(jsonPath("$.data.bestCorrect").value(3))
                .andExpect(jsonPath("$.data.bestTotal").value(5));
    }

    @Test
    void lessonAndHistoryAgreeWhenScalingTheScoreWouldOverflowABigint() throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Large scores " + uniqueSuffix());
        String token = api.registerStudent(uniqueEmail("wide-score"));
        long attemptId = api.submitQuiz(token, published.quizId(), true, "hǎo").required("attemptId").asLong();
        jdbc.update("update quiz_attempts set score = ?, max_score = ? where id = ?",
                Long.MAX_VALUE - 1, Long.MAX_VALUE, attemptId);
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.quiz.bestPercent").value(99));
        mockMvc.perform(api.authGet(STUDENT + "/quizzes/" + published.quizId() + "/attempts", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].percent").value(99));
    }

    @Test
    void catalogueShowsPublishedClassesAndLessonsOpenOnlyAfterJoining() throws Exception {
        String adminToken = api.adminToken();
        String title = "Journey class " + uniqueSuffix();
        PublishedClass published = api.publishedClass(adminToken, title, "First words");
        String draftTitle = "Journey hidden draft " + uniqueSuffix();
        api.draftClass(adminToken, draftTitle);
        String studentToken = api.registerStudent(uniqueEmail("journey-student"));

        // The catalogue lists the newest classes first.
        mockMvc.perform(get("/api/v1/public/classes?size=100"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[?(@.title == '" + title + "')]").isNotEmpty())
                .andExpect(jsonPath("$.data.items[?(@.title == '" + draftTitle + "')]").isEmpty());
        mockMvc.perform(get("/api/v1/public/categories"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].name").isString());
        mockMvc.perform(api.authGet(STUDENT + "/catalogue?size=100", studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[?(@.id == " + published.classId() + ")]").isNotEmpty());

        // Before joining: a preview, no lessons.
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.joined").value(false))
                .andExpect(jsonPath("$.data.archived").value(false))
                .andExpect(jsonPath("$.data.preview[0].lessons[0].title").value("First words"));
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), studentToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Join this class to open its lessons."))
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.data.classId").value(published.classId()))
                .andExpect(jsonPath("$.data.lessonId").value(published.lessonId()))
                .andExpect(jsonPath("$.data.length()").value(2));
        mockMvc.perform(api.authPost(STUDENT + "/quizzes/" + published.quizId() + "/attempts", studentToken))
                .andExpect(status().isConflict());

        api.join(studentToken, published.classId());
        api.join(studentToken, published.classId());
        mockMvc.perform(api.authGet(STUDENT, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.classes.length()").value(1))
                .andExpect(jsonPath("$.data.classes[0].summary.id").value(published.classId()))
                .andExpect(jsonPath("$.data.classes[0].progressPercent").value(0))
                .andExpect(jsonPath("$.data.classes[0].archived").value(false))
                .andExpect(jsonPath("$.data.classes[0].nextStep.lessonId").value(published.lessonId()))
                .andExpect(jsonPath("$.data.classes[0].nextStep.stepsDone").value(0))
                .andExpect(jsonPath("$.data.classes[0].nextStep.stepsTotal").value(4));
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), studentToken))
                .andExpect(jsonPath("$.data.joined").value(true))
                .andExpect(jsonPath("$.data.summary.lessonCount").value(4))
                .andExpect(jsonPath("$.data.units[0].lessons[0].status").value("NOT_STARTED"));
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.archived").value(false))
                .andExpect(jsonPath("$.data.quiz.questionCount").value(5));
    }

    @Test
    void cataloguePagesAndCountsExcludeJoinedClassesOnlyForTheLearner() throws Exception {
        String adminToken = api.adminToken();
        PublishedClass earlier = api.publishedClass(adminToken, "Earlier catalogue class " + uniqueSuffix());
        PublishedClass latest = api.publishedClass(adminToken, "Latest catalogue class " + uniqueSuffix());
        api.publishedLesson(adminToken, earlier.unitId(), "One more lesson");
        api.draftClass(adminToken, "Draft catalogue class " + uniqueSuffix());
        String studentToken = api.registerStudent(uniqueEmail("catalogue-pages"));
        api.join(studentToken, latest.classId());

        JsonNode firstPage = api.data(mockMvc.perform(get("/api/v1/public/classes?size=1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.items[0].id").value(latest.classId()))
                .andExpect(jsonPath("$.data.items[0].lessonCount").value(4))
                .andReturn());
        long publicTotal = firstPage.path("totalItems").asLong();
        mockMvc.perform(get("/api/v1/public/classes?page=1&size=1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].id").value(earlier.classId()))
                .andExpect(jsonPath("$.data.items[0].lessonCount").value(5))
                .andExpect(jsonPath("$.data.totalItems").value(publicTotal));
        mockMvc.perform(api.authGet(STUDENT + "/catalogue?size=1", studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].id").value(earlier.classId()))
                .andExpect(jsonPath("$.data.totalItems").value(publicTotal - 1));
        mockMvc.perform(api.authGet(STUDENT, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.moreClassCount").value(publicTotal - 1));
        mockMvc.perform(api.authGet(STUDENT + "/catalogue/membership", studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.joinedCount").value(1))
                .andExpect(jsonPath("$.data.plannedClassIds").isEmpty());
        mockMvc.perform(get("/api/v1/public/classes?page=" + Integer.MAX_VALUE + "&size=100"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty())
                .andExpect(jsonPath("$.data.page").value(Integer.MAX_VALUE))
                .andExpect(jsonPath("$.data.totalItems").value(publicTotal));
    }

    @Test
    void aLeaveOrUndoCanOnlyRemoveTheEnrolmentThatTheLearnerSaw() throws Exception {
        PublishedClass course = api.publishedClass(api.adminToken(), "Membership " + uniqueSuffix());
        String student = api.registerStudent(uniqueEmail("enrolment"));
        String path = STUDENT + "/" + course.classId();
        String first = "209380ef-1504-4f94-a849-000000001111";
        String second = "209380ef-1504-4f94-a849-000000002222";
        var result = api.data(mockMvc.perform(api.authPost(path + "/join", student).param("requestId", first))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.requestId").value(first)).andReturn());
        String original = result.required("id").asString();
        mockMvc.perform(api.authPost(path + "/join", student).param("requestId", second))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.requestId").value(first));
        mockMvc.perform(api.authGet(path, student))
                .andExpect(jsonPath("$.data.enrolment.requestId").value(first));
        mockMvc.perform(api.authPost(path + "/leave", student).param("expectedEnrolmentId", original))
                .andExpect(status().isOk());
        // A late retry must not silently undo the learner's decision to leave.
        mockMvc.perform(api.authPost(path + "/join", student).param("requestId", first))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(path, student)).andExpect(jsonPath("$.data.joined").value(false));
        mockMvc.perform(api.authPost(path + "/join", student).param("requestId", second))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.requestId").value(second));
        mockMvc.perform(api.authPost(path + "/leave", student).param("expectedEnrolmentId", original))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(path, student))
                .andExpect(jsonPath("$.data.joined").value(true))
                .andExpect(jsonPath("$.data.enrolment.requestId").value(second));
    }

    @Test
    void leavingAClassKeepsTheProgressForJoiningAgain() throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Leave class " + uniqueSuffix());
        String studentToken = api.registerStudent(uniqueEmail("leave-student"));
        api.join(studentToken, published.classId());
        long attemptId = api.submitQuiz(studentToken, published.quizId(), false, "hǎo").path("attemptId").asLong();
        long flashcardsId = activityIds(api.read(STUDENT + "/lessons/" + published.lessonId(), studentToken)).get("FLASHCARDS");
        mockMvc.perform(api.playCurrent(STUDENT + "/activities/FLASHCARDS/" + flashcardsId + "/complete", studentToken, null))
                .andExpect(status().isOk());

        mockMvc.perform(api.authPost(STUDENT + "/" + published.classId() + "/leave", studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("You left the class."));

        mockMvc.perform(api.authGet(STUDENT, studentToken))
                .andExpect(jsonPath("$.data.classes.length()").value(0));
        mockMvc.perform(api.authGet(STUDENT + "/catalogue?size=100", studentToken))
                .andExpect(jsonPath("$.data.items[?(@.id == " + published.classId() + ")]").isNotEmpty());
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), studentToken))
                .andExpect(jsonPath("$.data.joined").value(false));
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), studentToken))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(STUDENT + "/quiz-attempts/" + attemptId, studentToken))
                .andExpect(status().isConflict());
        // Leaving again is harmless.
        mockMvc.perform(api.authPost(STUDENT + "/" + published.classId() + "/leave", studentToken))
                .andExpect(status().isOk());

        api.join(studentToken, published.classId());
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.stepsDone").value(2))
                .andExpect(jsonPath("$.data.quiz.attemptCount").value(1))
                .andExpect(jsonPath("$.data.quiz.bestPercent").value(80))
                .andExpect(jsonPath("$.data.quiz.bestAttemptId").value(attemptId));
        mockMvc.perform(api.authGet(STUDENT + "/quiz-attempts/" + attemptId, studentToken))
                .andExpect(status().isOk());
    }

    /** Unread news about the lessons of a class goes when the learner leaves it; what they have read stays. */
    @Test
    void leavingAClassTakesBackItsUnreadNotices() throws Exception {
        PublishedClass left = api.publishedClass(api.adminToken(), "Left class " + uniqueSuffix());
        PublishedClass kept = api.publishedClass(api.adminToken(), "Kept class " + uniqueSuffix());
        String email = uniqueEmail("leave-notices");
        String token = api.registerStudent(email);
        Long userId = user(email).getId();
        for (PublishedClass joined : List.of(left, kept)) {
            api.join(token, joined.classId());
            for (String state : List.of("UNREAD", "READ")) {
                jdbc.update("""
                        insert into notifications (user_id, notification_type, title, message, target_type, target_id,
                            target_path, notification_status, read_at, created_at, updated_at)
                        values (?, 'LESSON_UPDATED', 'Lesson updated', 'New material.', 'LESSON', ?, ?, ?,
                            if(? = 'READ', now(6), null), now(6), now(6))
                        """, userId, joined.lessonId(),
                        "/student/classes/" + joined.classId() + "/lessons/" + joined.lessonId(), state, state);
            }
        }

        mockMvc.perform(api.authPost(STUDENT + "/" + left.classId() + "/leave", token)).andExpect(status().isOk());

        assertThat(jdbc.queryForList("select target_id, notification_status from notifications where user_id = ? order by id",
                userId).stream().map(row -> row.get("target_id") + " " + row.get("notification_status")))
                .containsExactly(left.lessonId() + " READ", kept.lessonId() + " UNREAD", kept.lessonId() + " READ");
    }

    @Test
    void classActivitiesUseThePublishedContentAndCountEachRunOnlyOnce() throws Exception {
        String admin = api.adminToken();
        PublishedClass course = api.publishedClass(admin, "Revision " + uniqueSuffix());
        String learner = api.registerStudent(uniqueEmail("activity-version"));
        api.join(learner, course.classId());
        Map<String, Long> activityIds = activityIds(api.read(STUDENT + "/lessons/" + course.lessonId(), learner));
        Long cards = activityIds.get("FLASHCARDS");
        String path = STUDENT + "/activities/flashcards/" + cards;
        String before = api.read(path, learner).required("revision").asString();
        // This activity uses the key phrases of the lesson. A publication keeps its activity ID.
        jdbc.update("update lesson_key_phrases set meaning = 'Updated' where lesson_id = ?", course.lessonId());
        mockMvc.perform(api.authPost(path + "/complete", learner)).andExpect(status().isConflict());
        mockMvc.perform(api.authPost(path + "/complete", learner).param("expectedRevision", before))
                .andExpect(status().isConflict());
        assertStepsDone(learner, course.lessonId(), 0);
        String after = api.read(path, learner).required("revision").asString();
        String operation = UUID.randomUUID().toString();
        for (int retry = 0; retry < 2; retry++) {
            mockMvc.perform(api.authPost(path + "/complete", learner).param("expectedRevision", after)
                            .param("operationId", operation))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.done").value(true));
        }
        assertThat(jdbc.queryForObject("""
                select times_completed from class_activity_completions
                where activity_type = 'FLASHCARDS' and activity_id = ?
                """, Integer.class, cards)).isEqualTo(1);
        String board = STUDENT + "/activities/matching/" + activityIds.get("MATCHING");
        JsonNode original = api.read(board, learner);
        String version = original.required("revision").asString();
        long hello = wordId(original, "你好");
        var originalPairs = List.of(new ChosenPair(hello, "hello"), new ChosenPair(wordId(original, "再见"), "goodbye"));
        String editor = "/api/v1/admin/lessons/" + course.lessonId() + "/activities/MATCHING/" + activityIds.get("MATCHING");
        mockMvc.perform(api.jsonPut(editor, admin, Map.of("type", "MATCHING", "title", "Greetings", "pairs", List.of(
                        Map.of("chinese", "你好", "pinyin", "nǐ hǎo", "meaning", "hi"),
                        Map.of("chinese", "再见", "pinyin", "zàijiàn", "meaning", "goodbye")))))
                .andExpect(status().isOk());
        assertThat(api.read(board, learner).required("revision").asString()).isEqualTo(version);
        api.publishLesson(admin, course.lessonId());
        mockMvc.perform(api.jsonPost(board + "/check", learner, Map.of("pairs", originalPairs)).param("expectedRevision", version))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPost(board + "/hint", learner, Map.of("wordId", hello)).param("expectedRevision", version))
                .andExpect(status().isConflict());
        assertStepsDone(learner, course.lessonId(), 1);
        JsonNode play = api.read(board, learner);
        var pairs = List.of(new ChosenPair(wordId(play, "你好"), "hi"), new ChosenPair(wordId(play, "再见"), "goodbye"));
        mockMvc.perform(api.jsonPost(board + "/check", learner, Map.of("pairs", pairs))
                        .param("expectedRevision", play.required("revision").asString())
                        .param("operationId", UUID.randomUUID().toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.done").value(true));
        assertStepsDone(learner, course.lessonId(), 2);
    }

    @Test
    void theLastUnfinishedActivityLeadsBackToTheLessonEvenIfTheQuizIsDone() throws Exception {
        PublishedClass course = api.publishedClass(api.adminToken(), "Out of order " + uniqueSuffix());
        String token = api.registerStudent(uniqueEmail("last-activity"));
        api.submitQuiz(token, course.quizId(), true, "hǎo");
        var ids = activityIds(api.read(STUDENT + "/lessons/" + course.lessonId(), token));
        String cards = STUDENT + "/activities/flashcards/" + ids.get("FLASHCARDS");
        String matching = STUDENT + "/activities/matching/" + ids.get("MATCHING");
        JsonNode board = api.read(matching, token);
        var pairs = List.of(new ChosenPair(wordId(board, "你好"), "hello"), new ChosenPair(wordId(board, "再见"), "goodbye"));
        mockMvc.perform(api.playCurrent(matching + "/check", token, Map.of("pairs", pairs)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.done").value(true));
        mockMvc.perform(api.playCurrent(STUDENT + "/activities/tracing/" + ids.get("TRACING") + "/complete", token, null))
                .andExpect(status().isOk());
        mockMvc.perform(api.authGet(cards, token)).andExpect(status().isOk()).andExpect(jsonPath("$.data.next").doesNotExist());
        mockMvc.perform(api.playCurrent(cards + "/complete", token, null)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(cards, token)).andExpect(status().isOk()).andExpect(jsonPath("$.data.next.type").value("TRACING"));
    }

    @Test
    void activitiesAndTheLessonQuizDriveLessonAndClassProgress() throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Progress class " + uniqueSuffix(), "Family");
        long classId = published.classId();
        long lessonId = published.lessonId();

        String email = uniqueEmail("progress-student");
        String studentToken = api.registerStudent(email);
        long studentId = studentProfile(email).getId();
        api.join(studentToken, classId);
        JsonNode lesson = api.data(mockMvc.perform(api.authGet(STUDENT + "/lessons/" + lessonId, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.activities[*].type", contains("FLASHCARDS", "TRACING", "MATCHING")))
                .andExpect(jsonPath("$.data.stepsTotal").value(4))
                .andExpect(jsonPath("$.data.status").value("NOT_STARTED"))
                .andReturn());
        Map<String, Long> activityIds = activityIds(lesson);
        String cards = STUDENT + "/activities/flashcards/" + activityIds.get("FLASHCARDS");
        String tracing = STUDENT + "/activities/tracing/" + activityIds.get("TRACING");
        String matching = STUDENT + "/activities/matching/" + activityIds.get("MATCHING");
        long quizId = lesson.required("quiz").path("id").asLong();
        assertThat(attemptRepository.findLessonQuizzes(studentId, List.of(lessonId)))
                .containsExactly(new QuizAttemptRepository.QuizState(lessonId, quizId, false, false, false));

        mockMvc.perform(api.authGet(cards, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.classId").value(classId))
                .andExpect(jsonPath("$.data.lessonId").value(lessonId))
                .andExpect(jsonPath("$.data.cards[0].chinese").value("你好"))
                .andExpect(jsonPath("$.data.number").value(1))
                .andExpect(jsonPath("$.data.hintsAllowed").value(true))
                .andExpect(jsonPath("$.data.next.type").value("TRACING"));
        mockMvc.perform(api.playCurrent(cards + "/complete", studentToken, null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.lessonCompletedNow").value(false));
        assertStepsDone(studentToken, lessonId, 1);
        // The activities can be done in any order: the one skipped comes after the last one.
        mockMvc.perform(api.authGet(matching, studentToken)).andExpect(jsonPath("$.data.next.type").value("TRACING"));
        mockMvc.perform(api.playCurrent(tracing + "/complete", studentToken, null)).andExpect(status().isOk());
        // With only Matching left, every other activity leads there, and Matching to the lesson and its quiz.
        for (String done : List.of(cards, tracing)) {
            mockMvc.perform(api.authGet(done, studentToken)).andExpect(jsonPath("$.data.next.type").value("MATCHING"));
        }
        mockMvc.perform(api.authGet(matching, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.next").doesNotExist());
        assertStepsDone(studentToken, lessonId, 2);

        // Matching is checked on the server: it cannot be marked done, and wrong pairs are reported.
        mockMvc.perform(api.playCurrent(matching + "/complete", studentToken, null)).andExpect(status().isBadRequest());
        JsonNode play = api.data(mockMvc.perform(api.authGet(matching, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.words.length()").value(2))
                .andExpect(jsonPath("$.data.meanings.length()").value(2))
                .andReturn());
        long helloId = wordId(play, "你好");
        long goodbyeId = wordId(play, "再见");
        mockMvc.perform(api.playCurrent(matching + "/check", studentToken, Map.of("pairs", List.of(
                        new ChosenPair(helloId, null), new ChosenPair(helloId, "hello"), new ChosenPair(goodbyeId, "goodbye")))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Choose one meaning per word."));
        assertStepsDone(studentToken, lessonId, 2);
        mockMvc.perform(api.playCurrent(matching + "/hint", studentToken, Map.of("wordId", goodbyeId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.meaning").value("goodbye"));
        mockMvc.perform(api.playCurrent(matching + "/check", studentToken, Map.of("pairs", List.of(
                        new ChosenPair(helloId, "goodbye"), new ChosenPair(goodbyeId, "hello")))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.done").value(false))
                .andExpect(jsonPath("$.data.pairs[?(@.correct == false)].wordId").isNotEmpty());
        assertStepsDone(studentToken, lessonId, 2);
        mockMvc.perform(api.playCurrent(matching + "/check", studentToken, Map.of("pairs", List.of(
                        new ChosenPair(helloId, "hello"), new ChosenPair(goodbyeId, "goodbye")))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.done").value(true));
        assertStepsDone(studentToken, lessonId, 3);
        mockMvc.perform(api.authGet(cards, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.next").doesNotExist());

        // Low scores stay available in history, but do not grant credit. Wrong items become practice snapshots.
        JsonNode low = api.submitQuiz(studentToken, quizId, false, "wrong");
        assertThat(low.path("percent").asInt()).isLessThan(80);
        assertThat(low.path("lessonStatus").asString()).isNotEqualTo("COMPLETED");
        assertThat(jdbc.queryForObject("select count(*) from learning_mistakes where student_id = ? and item_ref like 'CLASS#%'",
                Integer.class, studentId)).isGreaterThanOrEqualTo(2);
        // A quiz with one wrong answer completes the lesson; a perfect retake improves the best score.
        JsonNode result = api.submitQuiz(studentToken, quizId, false, "hǎo");
        assertThat(result.path("percent").asInt()).isEqualTo(80);
        assertThat(result.path("bestPercent").asInt()).isEqualTo(80);
        assertThat(result.path("bestCorrect").asInt()).isEqualTo(4);
        assertThat(result.path("bestTotal").asInt()).isEqualTo(5);
        assertThat(result.path("wrongCount").asInt()).isEqualTo(1);
        assertThat(result.path("lessonStatus").asString()).isEqualTo("COMPLETED");
        assertThat(result.path("questions").findValuesAsString("correct"))
                .containsExactly("false", "true", "true", "true", "true");
        assertThat(result.path("questions").get(0).path("explanation").asString()).isEqualTo("你好 is the answer.");
        // The whole lesson is done: going through it again keeps its order.
        mockMvc.perform(api.authGet(cards, studentToken)).andExpect(jsonPath("$.data.next.type").value("TRACING"));
        long firstAttemptId = result.path("attemptId").asLong();
        result = api.submitQuiz(studentToken, quizId, true, "hǎo");
        long bestAttemptId = result.path("attemptId").asLong();
        assertThat(result.required("wrongCount").asInt(-1)).isZero();
        assertThat(result.path("bestPercent").asInt()).isEqualTo(100);
        assertThat(result.path("lessonStatus").asString()).isEqualTo("COMPLETED");

        mockMvc.perform(api.authGet(STUDENT + "/" + classId, studentToken))
                .andExpect(jsonPath("$.data.completedLessons").value(1))
                .andExpect(jsonPath("$.data.summary.lessonCount").value(4))
                .andExpect(jsonPath("$.data.nextStep.lessonTitle").value("Family 2"));
        // All three submitted attempts count; the best one is the perfect retake.
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + lessonId, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.attemptCount").value(3))
                .andExpect(jsonPath("$.data.quiz.bestAttemptId").value(bestAttemptId));
        mockMvc.perform(api.authGet("/api/v1/students/rewards", studentToken))
                .andExpect(jsonPath("$.data.totalPoints").value(0));

        // A weaker retake says its own score and names the best one: "Your best is 5 out of 5 (100%)".
        result = api.submitQuiz(studentToken, quizId, false, "hǎo");
        assertThat(result.path("percent").asInt()).isEqualTo(80);
        assertThat(result.path("correctCount").asInt()).isEqualTo(4);
        assertThat(result.path("bestPercent").asInt()).isEqualTo(100);
        assertThat(result.path("bestCorrect").asInt()).isEqualTo(5);
        assertThat(result.path("bestTotal").asInt()).isEqualTo(5);

        // A tied high score belongs to the newest attempt. An open retake changes only the in-progress flag.
        long tiedId = api.submitQuiz(studentToken, quizId, true, "hǎo").path("attemptId").asLong();
        assertThat(attemptRepository.findLessonQuizzes(studentId, List.of(lessonId)))
                .containsExactly(new QuizAttemptRepository.QuizState(lessonId, quizId, true, false, true));
        api.startQuiz(studentToken, quizId);
        assertThat(attemptRepository.findLessonQuizzes(studentId, List.of(lessonId)))
                .containsExactly(new QuizAttemptRepository.QuizState(lessonId, quizId, true, true, true));
        mockMvc.perform(api.authGet(STUDENT + "/" + classId, studentToken))
                .andExpect(jsonPath("$.data.completedLessons").value(1));
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + lessonId, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.attemptCount").value(5))
                .andExpect(jsonPath("$.data.quiz.bestAttemptId").value(tiedId))
                .andExpect(jsonPath("$.data.quiz.inProgress").value(true));

        String history = STUDENT + "/quizzes/" + quizId + "/attempts";
        mockMvc.perform(api.authGet(history, studentToken).param("size", "2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(5))
                .andExpect(jsonPath("$.data.items[0].attemptId").value(tiedId))
                .andExpect(jsonPath("$.data.items[0].submittedAt").isString())
                .andExpect(jsonPath("$.data.items[1].percent").value(80));
        mockMvc.perform(api.authGet(history, studentToken).param("size", "2").param("page", "1"))
                .andExpect(jsonPath("$.data.items[0].attemptId").value(bestAttemptId))
                .andExpect(jsonPath("$.data.items[1].attemptId").value(firstAttemptId));
        String coach = "/api/v1/students/learn/coach";
        var task = api.read(coach, studentToken).required("task");
        String key = task.required("key").asString();
        String other = api.registerStudent(uniqueEmail("history-other"));
        mockMvc.perform(api.jsonPost(coach + "/" + lessonId, other, Map.of("key", key, "answer", "你好")))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPost(coach + "/" + lessonId, studentToken, Map.of("key", key, "answer", "错")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.correct").value(false));
        mockMvc.perform(api.jsonPost(coach + "/" + lessonId, studentToken, Map.of("key", key, "answer", "你好")))
                .andExpect(status().isConflict());
        String retryKey = api.read(coach, studentToken).required("task").required("key").asString();
        mockMvc.perform(api.jsonPost(coach + "/" + lessonId, studentToken, Map.of("key", retryKey, "answer", "你好")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.correct").value(true));
        assertThat(api.read(coach, studentToken).required("due").asInt()).isZero();
        mockMvc.perform(api.authGet(history, other)).andExpect(status().isConflict());
        api.join(other, classId);
        mockMvc.perform(api.authGet(history, other)).andExpect(jsonPath("$.data.totalItems").value(0));
        mockMvc.perform(api.authPost(STUDENT + "/" + classId + "/leave", studentToken)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(history, studentToken)).andExpect(status().isConflict());
    }

    @Test
    void anOldTabCannotOverwriteClearOrDiscardNewerQuizAnswers() throws Exception {
        PublishedClass course = api.publishedClass(api.adminToken(), "Shared quiz " + uniqueSuffix());
        String learner = api.registerStudent(uniqueEmail("shared-quiz"));
        JsonNode session = api.startQuiz(learner, course.quizId());
        long id = session.required("attemptId").asLong();
        String before = session.required("updatedAt").asString();
        String path = STUDENT + "/quiz-attempts/" + id;
        JsonNode question = session.required("questions").get(1);
        long questionId = question.required("id").asLong();
        var answer = Map.of("questionId", questionId, "answerText", "newer");
        String saved = api.okData(api.saveAnswer(learner, id, answer).param("expectedUpdatedAt", before))
                .required("updatedAt").asString();
        assertThat(saved).isNotEqualTo(before);
        // The same save again, as after a lost response: the page then still knows the version before it.
        for (String known : List.of(saved, before)) {
            mockMvc.perform(api.saveAnswer(learner, id, answer).param("expectedUpdatedAt", known))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.answerText").value("newer"))
                    .andExpect(jsonPath("$.data.updatedAt").value(saved));
        }
        mockMvc.perform(api.saveAnswer(learner, id, Map.of("questionId", questionId, "answerText", "older"))
                        .param("expectedUpdatedAt", before))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This quiz or your saved answers changed. Reload to review them."));
        String clear = path + "/answers/" + questionId;
        mockMvc.perform(api.authDelete(clear, learner).param("expectedUpdatedAt", before)).andExpect(status().isConflict());
        mockMvc.perform(api.authDelete(path, learner).param("expectedUpdatedAt", before)).andExpect(status().isConflict());
        String other = api.registerStudent(uniqueEmail("unrelated-quiz"));
        mockMvc.perform(api.authGet(path + "/state", other)).andExpect(status().isNotFound());
        JsonNode resumed = api.data(mockMvc.perform(api.authGet(path + "/state", learner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.submittedAt").doesNotExist()).andReturn());
        assertThat(resumed.required("answers").get(0).required("answerText").asString()).isEqualTo("newer");
        assertThat(resumed.required("updatedAt").asString()).isEqualTo(saved);
        String cleared = api.okData(api.authDelete(clear, learner).param("expectedUpdatedAt", saved))
                .required("updatedAt").asString();
        assertThat(cleared).isNotEqualTo(saved);
        mockMvc.perform(api.authDelete(clear, learner).param("expectedUpdatedAt", saved))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.replayState.length()").value(5))
                .andExpect(jsonPath("$.data.replayState[1].questionId").value(questionId))
                .andExpect(jsonPath("$.data.replayState[1].answerText").doesNotExist())
                .andExpect(jsonPath("$.data.updatedAt").value(cleared));
        mockMvc.perform(api.authDelete(path, learner).param("expectedUpdatedAt", cleared)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(path + "/state", learner)).andExpect(status().isNotFound());
    }

    @Test
    void quizAnswersAreSavedOneByOneWithHintsAndTheResultFollowsTheSubmit() throws Exception {
        PublishedClass published = api.publishedClassWithQuiz(api.adminToken(), "Quiz flow class " + uniqueSuffix(), true,
                "It starts with 你.");
        Long hintedQuiz = published.quizId();
        // Each weight fits the question's INT column. Their sum needs a wider attempt total.
        jdbc.update("update quiz_questions set points = ? where quiz_id = ?", 1_000_000_000, hintedQuiz);
        String studentToken = api.registerStudent(uniqueEmail("quiz-flow-student"));

        JsonNode session = api.startQuiz(studentToken, hintedQuiz);
        long attemptId = session.path("attemptId").asLong();
        assertThat(session.path("quiz").path("id").asLong()).isEqualTo(hintedQuiz);
        JsonNode questions = session.path("questions");
        assertThat(questions).hasSize(5);
        JsonNode first = questions.get(0);
        Map<String, Object> firstAnswer = option(first, 0);
        assertThat(first.path("hasHint").asBoolean()).isTrue();
        assertThat(first.path("options").get(0).has("correct")).isFalse();

        mockMvc.perform(api.jsonPost(STUDENT + "/quiz-attempts/" + attemptId + "/hint", studentToken,
                        Map.of("questionId", first.path("id").asLong())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.hint").value("It starts with 你."));
        JsonNode choice = api.okData(api.saveAnswer(studentToken, attemptId, firstAnswer));
        assertThat(choice.required("questionId").asLong()).isEqualTo(firstAnswer.get("questionId"));
        assertThat(choice.required("optionId").asLong()).isEqualTo(firstAnswer.get("optionId"));
        assertThat(choice.required("answerText").isNull()).isTrue();

        // Resuming returns the same attempt with the saved answer.
        JsonNode resumed = api.startQuiz(studentToken, hintedQuiz);
        assertThat(resumed.path("attemptId").asLong()).isEqualTo(attemptId);
        assertThat(resumed.path("answers")).hasSize(1);
        String version = resumed.required("updatedAt").asString();
        assertThat(choice.required("updatedAt").asString()).isEqualTo(version);
        mockMvc.perform(api.saveAnswer(studentToken, attemptId, firstAnswer).param("expectedUpdatedAt", version))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.replayState").doesNotHaveJsonPath())
                .andExpect(jsonPath("$.data.updatedAt").value(version));

        long typedQuestionId = questions.get(1).path("id").asLong();
        String typedAnswerPath = STUDENT + "/quiz-attempts/" + attemptId + "/answers/" + typedQuestionId;
        JsonNode typed = api.okData(api.saveAnswer(studentToken, attemptId,
                Map.of("questionId", typedQuestionId, "answerText", "\u200B  nǐ\u2060 hǎo  \u200B")));
        assertThat(typed.required("questionId").asLong()).isEqualTo(typedQuestionId);
        assertThat(typed.required("optionId").isNull()).isTrue();
        assertThat(typed.required("answerText").asString()).isEqualTo("nǐ hǎo");
        JsonNode withDraft = api.startQuiz(studentToken, hintedQuiz);
        assertThat(withDraft.required("answers")).hasSize(2);
        assertThat(typed.required("updatedAt")).isEqualTo(withDraft.required("updatedAt"));

        // The first choice matches, but a tab still at 'version' has never seen the newly typed answer.
        JsonNode replay = api.okData(api.saveAnswer(studentToken, attemptId, firstAnswer).param("expectedUpdatedAt", version));
        assertThat(replay.required("updatedAt")).isEqualTo(withDraft.required("updatedAt"));
        JsonNode state = replay.required("replayState");
        assertThat(state).hasSize(questions.size());
        for (int i = 0; i < questions.size(); i++) {
            assertThat(state.required(i).required("questionId")).isEqualTo(questions.required(i).required("id"));
        }
        assertThat(state.required(0).required("optionId").asLong()).isEqualTo(firstAnswer.get("optionId"));
        assertThat(state.required(1).required("answerText").asString()).isEqualTo("nǐ hǎo");
        assertThat(state.required(2).required("optionId").isNull()).isTrue();
        assertThat(state.required(2).required("answerText").isNull()).isTrue();
        mockMvc.perform(api.authDelete(typedAnswerPath, studentToken)).andExpect(status().isOk());
        mockMvc.perform(api.authDelete(typedAnswerPath, studentToken)).andExpect(status().isOk());
        JsonNode remainingAnswers = api.startQuiz(studentToken, hintedQuiz).path("answers");
        assertThat(remainingAnswers).hasSize(1);
        assertThat(remainingAnswers.get(0).path("questionId").asLong()).isEqualTo(first.path("id").asLong());

        // Another learner can't touch the attempt.
        String otherToken = api.registerStudent(uniqueEmail("quiz-flow-other"));
        api.join(otherToken, published.classId());
        mockMvc.perform(api.saveAnswer(otherToken, attemptId, firstAnswer)).andExpect(status().isNotFound());

        // The result opens once the attempt is submitted, and a submitted attempt takes no more answers.
        mockMvc.perform(api.authGet(STUDENT + "/quiz-attempts/" + attemptId, studentToken))
                .andExpect(status().isConflict());
        // As on the quiz page, an attempt is submitted with every question answered: an empty one is no lesson step.
        mockMvc.perform(api.authPost(STUDENT + "/quiz-attempts/" + attemptId + "/submit", studentToken))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Answer every question before you submit."));
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), studentToken))
                .andExpect(jsonPath("$.data.quiz.attemptCount").value(0))
                .andExpect(jsonPath("$.data.quiz.inProgress").value(true));
        mockMvc.perform(api.saveAnswer(studentToken, attemptId,
                        Map.of("questionId", typedQuestionId, "answerText", "nǐ")))
                .andExpect(status().isOk());
        mockMvc.perform(api.saveAnswer(studentToken, attemptId, option(questions.get(2), 1))).andExpect(status().isOk());
        mockMvc.perform(api.saveAnswer(studentToken, attemptId, option(questions.get(3), 0))).andExpect(status().isOk());
        mockMvc.perform(api.saveAnswer(studentToken, attemptId, option(questions.get(4), 0))).andExpect(status().isOk());
        mockMvc.perform(api.authPost(STUDENT + "/quiz-attempts/" + attemptId + "/submit", studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.bestPercent").value(60))
                .andExpect(jsonPath("$.data.correctCount").value(3))
                .andExpect(jsonPath("$.data.wrongCount").value(2));
        assertThat(attemptRepository.findById(attemptId).orElseThrow()).satisfies(attempt -> {
            assertThat(attempt.getScore()).isEqualTo(3_000_000_000L);
            assertThat(attempt.getMaxScore()).isEqualTo(5_000_000_000L);
        });
        mockMvc.perform(api.authGet(STUDENT + "/quiz-attempts/" + attemptId, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.id").value(hintedQuiz))
                .andExpect(jsonPath("$.data.correctCount").value(3));
        mockMvc.perform(api.saveAnswer(studentToken, attemptId, firstAnswer)).andExpect(status().isConflict());
        mockMvc.perform(api.authDelete(typedAnswerPath, studentToken)).andExpect(status().isConflict());
    }

    /** The review repeats what a question was about, a recording or a picture, and only for the learner who answered it. */
    @Test
    void theReviewHasTheRecordingAndThePictureOfAQuestion() throws Exception {
        PublishedClass course = api.publishedClass(api.adminToken(), "Review media " + uniqueSuffix());
        String recording = "https://media.example.test/hello.mp3";
        String picture = "https://media.example.test/goodbye.png";
        jdbc.update("update quiz_questions set audio_url = ? where quiz_id = ? and sort_order = 1", recording, course.quizId());
        jdbc.update("update quiz_questions set image_url = ? where quiz_id = ? and sort_order = 3", picture, course.quizId());
        String learner = api.registerStudent(uniqueEmail("review-media"));
        JsonNode submitted = api.submitQuiz(learner, course.quizId(), false, "hǎo");
        assertThat(submitted.at("/questions/0/audioUrl").asString()).isEqualTo(recording);
        String attempt = STUDENT + "/quiz-attempts/" + submitted.required("attemptId").asLong();
        mockMvc.perform(api.authGet(attempt, learner))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.questions[0].audioUrl").value(recording))
                .andExpect(jsonPath("$.data.questions[0].imageUrl").doesNotExist())
                .andExpect(jsonPath("$.data.questions[2].audioUrl").doesNotExist())
                .andExpect(jsonPath("$.data.questions[2].imageUrl").value(picture));

        String classmate = api.registerStudent(uniqueEmail("review-media-classmate"));
        api.join(classmate, course.classId());
        for (String path : List.of(attempt, attempt + "/state")) {
            mockMvc.perform(api.authGet(path, classmate))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.data").doesNotExist());
        }
    }

    /**
     * "Leave quiz" discards the open attempt with its saved answers; the next start is a new attempt. A submitted
     * attempt is never discarded, and discarding one already gone or belonging to another learner returns the same
     * idempotent OK response without modifying it.
     */
    @Test
    void leavingAQuizMidwayDiscardsTheOpenAttempt() throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Discard class " + uniqueSuffix());
        String studentToken = api.registerStudent(uniqueEmail("discard-student"));
        JsonNode session = api.startQuiz(studentToken, published.quizId());
        long attemptId = session.path("attemptId").asLong();
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("IN_PROGRESS"))
                .andExpect(jsonPath("$.data.stepsDone").value(0));
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), studentToken))
                .andExpect(jsonPath("$.data.units[0].lessons[0].status").value("IN_PROGRESS"))
                .andExpect(jsonPath("$.data.completedLessons").value(0));
        mockMvc.perform(api.saveAnswer(studentToken, attemptId, option(session.path("questions").get(0), 0)))
                .andExpect(status().isOk());
        String otherToken = api.registerStudent(uniqueEmail("discard-other"));
        api.join(otherToken, published.classId());
        JsonNode otherSession = api.startQuiz(otherToken, published.quizId());
        long otherAttemptId = otherSession.path("attemptId").asLong();
        mockMvc.perform(api.saveAnswer(otherToken, otherAttemptId, option(otherSession.path("questions").get(0), 0)))
                .andExpect(status().isOk());

        // Discarding another learner's attempt has no effect and returns the same idempotent response as a missing id
        // so attempt ids cannot be probed across accounts.
        mockMvc.perform(api.authDelete(STUDENT + "/quiz-attempts/" + attemptId, otherToken))
                .andExpect(status().isOk());
        assertThat(attemptRepository.findById(attemptId)).isPresent();
        mockMvc.perform(api.authDelete(STUDENT + "/quiz-attempts/" + attemptId, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Quiz attempt discarded."));

        assertThat(attemptRepository.findById(attemptId)).isEmpty();
        assertThat(answerRepository.findByQuizAttemptIdOrderByCreatedAtAscIdAsc(attemptId)).isEmpty();
        assertThat(api.startQuiz(otherToken, published.quizId()).path("answers")).hasSize(1);
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), studentToken))
                .andExpect(jsonPath("$.data.quiz.inProgress").value(false))
                .andExpect(jsonPath("$.data.status").value("NOT_STARTED"))
                .andExpect(jsonPath("$.data.quiz.attemptCount").value(0));
        // Sent again (a retried request): already gone, nothing to do.
        mockMvc.perform(api.authDelete(STUDENT + "/quiz-attempts/" + attemptId, studentToken))
                .andExpect(status().isOk());

        JsonNode fresh = api.startQuiz(studentToken, published.quizId());
        assertThat(fresh.path("attemptId").asLong()).isNotEqualTo(attemptId);
        assertThat(fresh.path("answers")).isEmpty();
        long submittedId = api.submitQuiz(studentToken, published.quizId(), true, "hǎo").path("attemptId").asLong();
        assertThat(submittedId).isEqualTo(fresh.path("attemptId").asLong());
        mockMvc.perform(api.authGet(STUDENT + "/quiz-attempts/" + submittedId + "/state", studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.attemptId").value(submittedId))
                .andExpect(jsonPath("$.data.submittedAt").isString());
        mockMvc.perform(api.authDelete(STUDENT + "/quiz-attempts/" + submittedId, studentToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This quiz attempt has already been submitted."));
        mockMvc.perform(api.authGet(STUDENT + "/quiz-attempts/" + submittedId, studentToken))
                .andExpect(status().isOk());
    }

    @Test
    void watchingAVideoStartsOnlyThatLearnersLessonWithoutCompletingAStep() throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Video progress class " + uniqueSuffix());
        Long classId = published.classId();
        Long lessonId = published.lessonId();
        String watcher = api.registerStudent(uniqueEmail("video-watcher"));
        String classmate = api.registerStudent(uniqueEmail("video-classmate"));
        api.join(watcher, classId);
        api.join(classmate, classId);
        String lessonPath = STUDENT + "/lessons/" + lessonId;
        mockMvc.perform(api.authPost(lessonPath + "/video/watched", watcher))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.authPost(lessonPath + "/video/watched", watcher).param("videoId", "0"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Reload the lesson to confirm the current video."));
        JsonNode lesson = api.data(mockMvc.perform(api.authGet(lessonPath, watcher))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.video.watched").value(false))
                .andExpect(jsonPath("$.data.status").value("NOT_STARTED")).andReturn());
        mockMvc.perform(api.authPost(lessonPath + "/video/watched", watcher)
                        .param("videoId", lesson.required("video").required("id").asString()))
                .andExpect(status().isOk());
        mockMvc.perform(api.authGet(lessonPath, watcher))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.video.title").value("Saying hello"))
                .andExpect(jsonPath("$.data.video.durationSeconds").value(280))
                .andExpect(jsonPath("$.data.video.streamPath").isString())
                .andExpect(jsonPath("$.data.video.watched").value(true))
                .andExpect(jsonPath("$.data.status").value("IN_PROGRESS"))
                .andExpect(jsonPath("$.data.stepsDone").value(0));
        mockMvc.perform(api.authGet(lessonPath, classmate))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.video.watched").value(false))
                .andExpect(jsonPath("$.data.status").value("NOT_STARTED"));
        mockMvc.perform(api.authGet(STUDENT + "/" + classId, watcher))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.units[0].lessons[0].status").value("IN_PROGRESS"))
                .andExpect(jsonPath("$.data.completedLessons").value(0));
    }

    /**
     * With "Allow SparkBot hints" off, the lesson offers no hints: no quiz question offers one, the server refuses to
     * give it, and the matching activity has no hint either.
     */
    @Test
    void aLessonWithoutHintsOffersNone() throws Exception {
        PublishedClass published = api.publishedClassWithQuiz(api.adminToken(), "No hints class " + uniqueSuffix(), false,
                "It starts with 你.");
        String studentToken = api.registerStudent(uniqueEmail("no-hints-student"));

        JsonNode session = api.startQuiz(studentToken, published.quizId());
        JsonNode first = session.path("questions").get(0);
        assertThat(first.required("hasHint").asBoolean(true)).isFalse();
        mockMvc.perform(api.jsonPost(STUDENT + "/quiz-attempts/" + session.path("attemptId").asLong() + "/hint", studentToken,
                        Map.of("questionId", first.path("id").asLong())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Hints are not available in this quiz."));

        String matching = STUDENT + "/activities/matching/"
                + activityIds(api.read(STUDENT + "/lessons/" + published.lessonId(), studentToken)).get("MATCHING");
        JsonNode play = api.data(mockMvc.perform(api.authGet(matching, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.hintsAllowed").value(false))
                .andReturn());
        mockMvc.perform(api.playCurrent(matching + "/hint", studentToken, Map.of("wordId", wordId(play, "你好"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Hints are not available in this activity."));
    }

    /**
     * An admin archives a class: it leaves the catalogue, and the learners who joined keep it read-only on My classes
     * (its lessons, the video listed without a link, their results), until an admin restores it.
     */
    @Test
    void anArchivedClassIsReadOnlyToItsLearners() throws Exception {
        String adminToken = api.adminToken();
        PublishedClass published = api.publishedClass(adminToken, "Archived class " + uniqueSuffix());
        String studentToken = api.registerStudent(uniqueEmail("archived-student"));
        long attemptId = api.submitQuiz(studentToken, published.quizId(), true, "hǎo").path("attemptId").asLong();
        long retakeId = api.answerQuiz(studentToken, published.quizId(), false, "hǎo");
        JsonNode lesson = api.read(STUDENT + "/lessons/" + published.lessonId(), studentToken);
        long flashcardsId = activityIds(lesson).get("FLASHCARDS");

        mockMvc.perform(api.authPost("/api/v1/admin/classes/" + published.classId() + "/archive", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ARCHIVED"));

        mockMvc.perform(api.authGet(STUDENT, studentToken))
                .andExpect(jsonPath("$.data.classes[0].archived").value(true))
                .andExpect(jsonPath("$.data.classes[0].archivedAt").isString())
                .andExpect(jsonPath("$.data.classes[0].completedLessons").value(0))
                .andExpect(jsonPath("$.data.classes[0].nextStep").doesNotExist());
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.joined").value(true))
                .andExpect(jsonPath("$.data.archived").value(true))
                .andExpect(jsonPath("$.data.archivedAt").isString())
                .andExpect(jsonPath("$.data.nextStep").doesNotExist());
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.archived").value(true))
                .andExpect(jsonPath("$.data.video.title").value("Saying hello"))
                .andExpect(jsonPath("$.data.video.durationSeconds").value(280))
                .andExpect(jsonPath("$.data.video.streamPath").doesNotExist())
                .andExpect(jsonPath("$.data.video.externalUrl").doesNotExist())
                .andExpect(jsonPath("$.data.quiz.bestPercent").value(100));
        mockMvc.perform(api.authGet(STUDENT + "/quiz-attempts/" + attemptId, studentToken)).andExpect(status().isOk());

        // Nothing changes in it: no quiz, no activity, no video progress, and it can't be left.
        mockMvc.perform(api.authDelete(STUDENT + "/quiz-attempts/" + retakeId, studentToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(ARCHIVED_READ_ONLY));
        assertThat(answerRepository.findByQuizAttemptIdOrderByCreatedAtAscIdAsc(retakeId)).hasSize(5);
        mockMvc.perform(api.authPost(STUDENT + "/quizzes/" + published.quizId() + "/attempts", studentToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(ARCHIVED_READ_ONLY));
        mockMvc.perform(api.authPost(STUDENT + "/activities/FLASHCARDS/" + flashcardsId + "/complete", studentToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(ARCHIVED_READ_ONLY));
        mockMvc.perform(api.authPost(STUDENT + "/lessons/" + published.lessonId() + "/video/watched", studentToken)
                        .param("videoId", lesson.required("video").required("id").asString()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(ARCHIVED_READ_ONLY));
        mockMvc.perform(api.authPost(STUDENT + "/" + published.classId() + "/leave", studentToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(
                        "An archived class can't be left. You can still open its lessons and your results."));

        // Nobody new finds or joins it.
        String newcomer = api.registerStudent(uniqueEmail("archived-newcomer"));
        mockMvc.perform(api.authGet(STUDENT + "/catalogue?size=100", newcomer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isArray())
                .andExpect(jsonPath("$.data.items[?(@.id == " + published.classId() + ")]").isEmpty());
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), newcomer))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.authPost(STUDENT + "/" + published.classId() + "/join", newcomer))
                .andExpect(status().isNotFound());

        // Restored, it is open again; an archived lesson inside it returns 404 (not 409) to non-members.
        mockMvc.perform(api.authPost("/api/v1/admin/classes/" + published.classId() + "/restore", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
        mockMvc.perform(api.authPost("/api/v1/admin/lessons/" + published.lessonId() + "/archive", adminToken))
                .andExpect(status().isOk());
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + published.lessonId(), newcomer))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.authPost("/api/v1/admin/lessons/" + published.lessonId() + "/restore", adminToken))
                .andExpect(status().isOk());
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), studentToken))
                .andExpect(jsonPath("$.data.archived").value(false))
                .andExpect(jsonPath("$.data.archivedAt").doesNotExist());
        mockMvc.perform(api.authPost(STUDENT + "/quizzes/" + published.quizId() + "/attempts", studentToken))
                .andExpect(status().isOk());
    }

    private void assertStepsDone(String studentToken, Long lessonId, int stepsDone) throws Exception {
        mockMvc.perform(api.authGet(STUDENT + "/lessons/" + lessonId, studentToken))
                .andExpect(jsonPath("$.data.stepsDone").value(stepsDone));
    }

    private static Map<String, Long> activityIds(JsonNode lesson) {
        Map<String, Long> ids = new HashMap<>();
        lesson.required("activities").forEach(activity ->
                ids.put(activity.required("type").asString(), activity.required("id").asLong()));
        return ids;
    }

    /** The answer choosing the option at {@code index} (0 is the right one in the test quizzes). */
    private static Map<String, Object> option(JsonNode question, int index) {
        return Map.of("questionId", question.path("id").asLong(),
                "optionId", question.path("options").get(index).path("id").asLong());
    }

    private static long wordId(JsonNode play, String chinese) {
        for (JsonNode word : play.path("words")) {
            if (word.path("chinese").asString().equals(chinese)) {
                return word.path("id").asLong();
            }
        }
        throw new AssertionError("No word " + chinese);
    }
}
