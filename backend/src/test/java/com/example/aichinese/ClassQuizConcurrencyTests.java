package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.readCommitted;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Callable;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;

import com.example.aichinese.dto.classes.QuizSubmissionAnswerRequest;
import com.example.aichinese.repository.QuizAttemptAnswerRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.classes.ClassQuizService;
import com.example.aichinese.service.classes.LessonEditorService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.LearningApiTestClient;
import com.example.aichinese.support.LearningApiTestClient.PublishedClass;

import jakarta.persistence.EntityManager;

/** Quiz writes from two learner tabs, or from a learner and an admin publishing changed questions. */
class ClassQuizConcurrencyTests extends ApiIntegrationTest {

    @Autowired
    private LessonEditorService lessonEditor;

    @Autowired
    private ClassQuizService quizzes;

    @Autowired
    private QuizAttemptAnswerRepository answers;

    @Autowired
    private PlatformTransactionManager transactions;

    @Test
    void discardRemovesAnswersAlreadyManagedInTheTransaction(@Autowired EntityManager entityManager) throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Discard current answers " + uniqueSuffix());
        String email = uniqueEmail("discard-managed");
        var session = api.startQuiz(api.registerStudent(email), published.quizId());
        long attemptId = session.path("attemptId").asLong();
        var question = session.path("questions").get(0);
        var answer = new QuizSubmissionAnswerRequest(question.path("id").asLong(),
                question.path("options").get(0).path("id").asLong(), null);
        SecurityUserDetails learner = principalFor(email);

        readCommitted(transactions).executeWithoutResult(status -> {
            quizzes.saveAnswer(learner, attemptId, answer, null);
            var saved = answers.findByQuizAttemptIdOrderByCreatedAtAscIdAsc(attemptId).getFirst();
            assertThat(entityManager.contains(saved)).isTrue();
            quizzes.discard(learner, attemptId, null);
            entityManager.flush();
        });

        assertThat(jdbc.queryForObject("select count(*) from quiz_attempts where id = ?", Integer.class, attemptId))
                .isZero();
        assertThat(jdbc.queryForObject("select count(*) from quiz_attempt_answers where quiz_attempt_id = ?",
                Integer.class, attemptId)).isZero();
    }

    @Test
    void submittingGradesOnlyAnswersTheLearnerReviewed() throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Review before grading " + uniqueSuffix());
        String token = api.registerStudent(uniqueEmail("review-answers"));
        long attemptId = api.answerQuiz(token, published.quizId(), true, "hǎo");
        String submit = "/api/v1/students/classes/quiz-attempts/" + attemptId + "/submit";
        var first = api.startQuiz(token, published.quizId()).required("answers");

        api.answerQuiz(token, published.quizId(), false, "hǎo");
        mockMvc.perform(api.jsonPost(submit, token, Map.of("expectedAnswers", first)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This quiz or your saved answers changed. Reload to review them."));
        var second = api.startQuiz(token, published.quizId()).required("answers");
        api.answerQuiz(token, published.quizId(), false, "other");
        mockMvc.perform(api.jsonPost(submit, token, Map.of("expectedAnswers", second)))
                .andExpect(status().isConflict());
        var latest = api.startQuiz(token, published.quizId()).required("answers");
        mockMvc.perform(api.jsonPost(submit, token, Map.of("expectedAnswers", Collections.nCopies(5, latest.get(0)))))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPost(submit, token, Map.of("expectedAnswers", latest)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.attemptId").value(attemptId))
                .andExpect(jsonPath("$.data.correctCount").value(3));
    }

    @Test
    void concurrentStartsResumeOneAttempt() throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Two tabs " + uniqueSuffix());
        String email = uniqueEmail("two-starts");
        api.join(api.registerStudent(email), published.classId());
        SecurityUserDetails learner = principalFor(email);

        long resumed = whileFirstWriteCommits("student_profiles", () -> quizzes.start(learner, published.quizId()),
                () -> quizzes.start(learner, published.quizId()).attemptId());

        assertThat(jdbc.queryForList("select id from quiz_attempts where student_id = ? and quiz_id = ?",
                Long.class, studentProfile(email).getId(), published.quizId())).containsExactly(resumed);
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void aSecondTabCannotEditOrDiscardAnAttemptBeingSubmitted(boolean discard) throws Exception {
        PublishedClass published = api.publishedClass(api.adminToken(), "Submitting " + uniqueSuffix());
        String email = uniqueEmail("submit-race");
        String token = api.registerStudent(email);
        long attemptId = api.answerQuiz(token, published.quizId(), true, "hǎo");
        SecurityUserDetails learner = principalFor(email);
        long questionId = quizzes.start(learner, published.quizId()).questions().stream()
                .filter(question -> "FILL_BLANK".equals(question.type())).findFirst().orElseThrow().id();

        assertHttpError(() -> whileFirstWriteCommits("student_profiles", () -> quizzes.submit(learner, attemptId, null), () -> {
            if (discard) {
                quizzes.discard(learner, attemptId, null);
            } else {
                quizzes.saveAnswer(learner, attemptId, new QuizSubmissionAnswerRequest(questionId, null, "late edit"), null);
            }
            return null;
        }), 409);
        assertThat(quizzes.result(learner, attemptId).questions())
                .anyMatch(question -> question.questionId().equals(questionId)
                        && question.correct() && "hǎo".equals(question.yourAnswer()));
    }

    /**
     * Submission and publishing take shared and exclusive locks on the same class.
     * When a learner submits first, publishing waits for the commit, then checks that the quiz
     * is now locked and preserves the answered questions cleanly.
     */
    @Test
    void anAttemptSubmittedWhileChangedQuestionsArePublishedKeepsItsAnswers() throws Exception {
        String adminToken = api.adminToken();
        PublishedClass published = api.publishedClass(adminToken, "Publish race " + uniqueSuffix());
        String email = uniqueEmail("publish-race-learner");
        String learnerToken = api.registerStudent(email);
        long attemptId = api.answerQuiz(learnerToken, published.quizId(), true, "hǎo");
        editThirdQuestion(adminToken, published.lessonId(), "Which word means bye?");
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        SecurityUserDetails learner = principalFor(email);

        whileFirstWriteCommits("course_packages", () -> quizzes.submit(learner, attemptId, null), () -> {
            lessonEditor.publish(admin, published.lessonId(), null);
            return null;
        });

        assertThat(answers.findByQuizAttemptIdOrderByCreatedAtAscIdAsc(attemptId)).hasSize(5);
        mockMvc.perform(api.authGet("/api/v1/students/classes/quiz-attempts/" + attemptId, learnerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.correctCount").value(5))
                .andExpect(jsonPath("$.data.questions[2].text").value("Which word means goodbye?"))
                .andExpect(jsonPath("$.data.questions[2].yourAnswer").value("再见"));
    }

    /**
     * A concurrent submission waits for publishing and sees only the edited question as unanswered.
     */
    @Test
    void aSubmitWaitingBehindPublishedQuestionReplacementIsRejectedInsteadOfScoringZero() throws Exception {
        String adminToken = api.adminToken();
        PublishedClass published = api.publishedClass(adminToken, "Publish-first race " + uniqueSuffix());
        String email = uniqueEmail("publish-first-learner");
        String learnerToken = api.registerStudent(email);
        // Written before the attempt began, the change reaches the learner with its publication.
        editThirdQuestion(adminToken, published.lessonId(), "Which word means see you later?");
        long attemptId = api.answerQuiz(learnerToken, published.quizId(), true, "hǎo");
        var before = api.startQuiz(learnerToken, published.quizId());
        assertThat(before.required("revised").asBoolean(true)).isFalse();
        String staleVersion = before.required("updatedAt").asText();
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        SecurityUserDetails learner = principalFor(email);

        assertHttpError(() -> whileFirstWriteCommits("course_packages",
                () -> lessonEditor.publish(admin, published.lessonId(), null),
                () -> quizzes.submit(learner, attemptId, null)), 400, "Answer every question before you submit.");

        assertThat(jdbc.queryForObject(
                "select count(*) from quiz_attempts where id = ? and submitted = true", Integer.class, attemptId))
                .isZero();
        var after = api.startQuiz(learnerToken, published.quizId());
        assertThat(after.required("attemptId").asLong()).isEqualTo(attemptId);
        assertThat(after.required("updatedAt").asText()).isNotEqualTo(staleVersion);
        assertThat(after.required("answers")).hasSize(4);
        assertThat(after.required("revised").asBoolean()).isTrue();
        for (int index : new int[]{0, 1, 3, 4}) {
            assertThat(after.required("questions").get(index)).isEqualTo(before.required("questions").get(index));
        }
        var revised = after.required("questions").get(2);
        assertThat(revised.required("text").asText()).isEqualTo("Which word means see you later?");
        String path = "/api/v1/students/classes/quiz-attempts/" + attemptId;
        mockMvc.perform(api.authDelete(path, learnerToken).param("expectedUpdatedAt", staleVersion))
                .andExpect(status().isConflict());
        Map<String, Long> answer = Map.of("questionId", revised.required("id").asLong(),
                "optionId", revised.required("options").get(0).required("id").asLong());
        mockMvc.perform(api.saveAnswer(learnerToken, attemptId, answer).param("expectedUpdatedAt", staleVersion))
                .andExpect(status().isConflict());
        mockMvc.perform(api.saveAnswer(learnerToken, attemptId, answer)
                .param("expectedUpdatedAt", after.required("updatedAt").asText())).andExpect(status().isOk());
        assertThat(api.startQuiz(learnerToken, published.quizId()).required("revised").asBoolean(true)).isFalse();
        mockMvc.perform(api.authPost(path + "/submit", learnerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.correctCount").value(5));
    }

    /**
     * Saving an answer takes a shared class lock too. When publishing acquires the write lock first and
     * replaces questions, a concurrent saveAnswer referencing the replaced question waits on the class lock and is
     * cleanly rejected with 400 instead of inserting an orphaned answer against a deleted question.
     */
    @Test
    void aSaveAnswerWaitingBehindPublishedQuestionReplacementIsRejectedCleanly() throws Exception {
        String adminToken = api.adminToken();
        PublishedClass published = api.publishedClass(adminToken, "Save-publish race " + uniqueSuffix());
        String email = uniqueEmail("save-publish-learner");
        String learnerToken = api.registerStudent(email);
        var session = api.startQuiz(learnerToken, published.quizId());
        long attemptId = session.path("attemptId").asLong();
        var thirdQuestion = session.path("questions").get(2);
        long oldQuestionId = thirdQuestion.path("id").asLong();
        long oldOptionId = thirdQuestion.path("options").get(0).path("id").asLong();
        editThirdQuestion(adminToken, published.lessonId(), "Which word means see you soon?");
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        SecurityUserDetails learner = principalFor(email);

        assertHttpError(() -> whileFirstWriteCommits("course_packages",
                () -> lessonEditor.publish(admin, published.lessonId(), null),
                () -> quizzes.saveAnswer(learner, attemptId,
                        new QuizSubmissionAnswerRequest(oldQuestionId, oldOptionId, null), null)),
                400, "Question does not belong to this quiz.");

        assertThat(answers.findByQuizAttemptIdOrderByCreatedAtAscIdAsc(attemptId)).isEmpty();
    }

    private void editThirdQuestion(String adminToken, long lessonId, String prompt) throws Exception {
        String lesson = "/api/v1/admin/lessons/" + lessonId;
        long thirdQuestion = api.data(mockMvc.perform(api.authGet(lesson, adminToken)).andReturn())
                .required("quiz").path("questions").get(2).path("id").asLong();
        Map<String, Object> changed = new HashMap<>(LearningApiTestClient.quizQuestions().get(2));
        changed.put("questionText", prompt);
        mockMvc.perform(api.jsonPut(lesson + "/questions/" + thirdQuestion, adminToken, changed))
                .andExpect(status().isOk());
    }

    private <T> T whileFirstWriteCommits(String table, Runnable first, Callable<T> later) throws Exception {
        return withRowLock(jdbc, table, readCommitted(transactions), first, later);
    }
}
