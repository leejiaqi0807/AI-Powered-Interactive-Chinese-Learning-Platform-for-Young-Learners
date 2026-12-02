package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.readCommitted;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.QuizSubmissionAnswerRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.PlatformTransactionManager;

import com.example.aichinese.dto.classes.LessonViews.QuizResult;
import com.example.aichinese.entity.enums.RewardBadge;
import com.example.aichinese.repository.StudentBadgeRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.classes.ClassAuthoringService;
import com.example.aichinese.service.classes.ClassQuizService;
import com.example.aichinese.service.classes.LessonEditorService;
import com.example.aichinese.service.classes.StudentClassActivityService;
import com.example.aichinese.service.classes.StudentClassService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.TestUploadFixtures;

/**
 * Overlapping class requests from one learner. The first request holds its transaction open after taking the student
 * lock so the second must wait on {@code student_profiles} and recheck enrolment and existing progress after commit.
 */
class ClassProgressConcurrencyTests extends ApiIntegrationTest {

    @Autowired
    private ClassQuizService quizzes;

    @Autowired
    private StudentClassService classes;

    @Autowired
    private StudentClassActivityService activities;

    @Autowired
    private ClassAuthoringService authoring;

    @Autowired
    private LessonEditorService lessonEditor;

    @Autowired
    private StudentBadgeRepository studentBadgeRepository;

    @Autowired
    private PlatformTransactionManager transactions;

    @Test
    void concurrentFirstJoinsAndFirstVideoViewsEachKeepOneRecord() throws Exception {
        String email = uniqueEmail("class-first-join-watch");
        api.registerStudentAccount(email);
        var published = api.publishedClass(api.adminToken(), "First join and view " + uniqueSuffix());
        var learner = principalFor(email);
        long studentId = studentProfile(email).getId();

        Supplier<Boolean> join = () -> {
            classes.join(learner, published.classId(), null);
            return classes.classPage(learner, published.classId()).joined();
        };
        assertThat(whileTheFirstHoldsTheLock(join, join)).containsExactly(true, true);
        assertThat(jdbc.queryForObject("select count(*) from class_enrolments where student_id = ? and course_package_id = ?",
                Long.class, studentId, published.classId())).isOne();

        long watchedVideoId = activeVideoId(published.lessonId());
        Supplier<Boolean> watch = () -> {
            classes.markVideoWatched(learner, published.lessonId(), watchedVideoId);
            return classes.lesson(learner, published.lessonId()).video().watched();
        };
        assertThat(whileTheFirstHoldsTheLock(watch, watch)).containsExactly(true, true);
        assertThat(jdbc.queryForObject("""
                select count(*) from video_progress vp
                join recorded_lesson_videos v on v.id = vp.recorded_video_id
                where vp.student_id = ? and v.lesson_id = ?
                """, Long.class, studentId, published.lessonId())).isOne();
    }

    @Test
    void joinWaitingForAnArchiveCannotEnrolANewLearner() throws Exception {
        String email = uniqueEmail("student-join-during-class-archive");
        api.registerStudentAccount(email);
        long classId = api.publishedClass(api.adminToken(), "Archive during join " + uniqueSuffix()).classId();
        var learner = principalFor(email);
        var admin = principalFor(ADMIN_EMAIL);
        long studentId = studentProfile(email).getId();

        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> authoring.archive(admin, classId),
                () -> {
                    assertHttpError(() -> classes.join(learner, classId, null), 404);
                    return null;
                });
        assertThat(jdbc.queryForObject("select count(*) from class_enrolments where student_id = ? and course_package_id = ?",
                Long.class, studentId, classId)).isZero();
    }

    @Test
    void activityCompletionWaitingForALeaveMustRecheckEnrolment() throws Exception {
        String email = uniqueEmail("leave-during-activity");
        String token = api.registerStudent(email);
        var published = api.publishedClass(api.adminToken(), "Leave during activity " + uniqueSuffix());
        api.join(token, published.classId());
        var learner = principalFor(email);
        long studentId = studentProfile(email).getId();
        var flashcards = classes.lesson(learner, published.lessonId()).activities().stream()
                .filter(step -> step.type().equals("FLASHCARDS")).findFirst().orElseThrow();

        withRowLock(jdbc, "student_profiles", readCommitted(transactions),
                () -> classes.leave(learner, published.classId()),
                () -> {
                    assertHttpError(() -> activities.complete(learner, flashcards.type(), flashcards.id()),
                            409, "Join this class to open its lessons.");
                    return null;
                });

        assertThat(classes.classPage(learner, published.classId()).joined()).isFalse();
        assertThat(jdbc.queryForObject("select count(*) from class_activity_completions where student_id = ? and lesson_id = ?",
                Long.class, studentId, published.lessonId())).isZero();
        assertThat(jdbc.queryForObject("select count(*) from lesson_progress where student_id = ? and lesson_id = ?",
                Long.class, studentId, published.lessonId())).isZero();
    }

    @Test
    void anAttemptSubmittedTwiceAtOnceIsSubmittedOnce() throws Exception {
        String email = uniqueEmail("quiz-double-submit");
        String learnerToken = api.registerStudent(email);
        long quizId = api.publishedClass(api.adminToken(), "Double submit " + uniqueSuffix()).quizId();
        long attemptId = api.answerQuiz(learnerToken, quizId, true, "hǎo");
        SecurityUserDetails learner = principalFor(email);

        List<QuizResult> results = whileTheFirstHoldsTheLock(
                () -> quizzes.submit(learner, attemptId), () -> quizzes.submit(learner, attemptId));

        assertThat(results).extracting(QuizResult::attemptId).containsOnly(attemptId);
        assertThat(results).extracting(QuizResult::percent).containsOnly(100);
        // Both requests return the first submission time, rounded on its way through the database.
        assertThat(results.get(1).submittedAt()).isCloseTo(results.get(0).submittedAt(), within(1, ChronoUnit.MILLIS));
    }

    @Test
    void twoQuizzesThatEarnTheFirstQuizStarAtOnceAreBothSubmitted() throws Exception {
        String email = uniqueEmail("quiz-star-race");
        String learnerToken = api.registerStudent(email);
        String adminToken = api.adminToken();
        long firstAttempt = api.answerQuiz(learnerToken,
                api.publishedClass(adminToken, "Quiz Star race A " + uniqueSuffix()).quizId(), true, "hǎo");
        long secondAttempt = api.answerQuiz(learnerToken,
                api.publishedClass(adminToken, "Quiz Star race B " + uniqueSuffix()).quizId(), true, "hǎo");
        SecurityUserDetails learner = principalFor(email);

        List<QuizResult> results = whileTheFirstHoldsTheLock(
                () -> quizzes.submit(learner, firstAttempt), () -> quizzes.submit(learner, secondAttempt));

        assertThat(results).extracting(QuizResult::percent).containsOnly(100);
        assertThat(studentBadgeRepository.existsByStudentIdAndBadgeName(
                studentProfile(email).getId(), RewardBadge.QUIZ_STAR.badgeName())).isTrue();
    }

    /**
     * Watching takes a share lock on the active video row while publishing takes a write lock before deciding whether
     * to delete or deactivate the superseded video. When the learner locks first, publishing waits, observes the new
     * progress row, and deactivates the old video instead of failing on the foreign key.
     */
    @Test
    void videoWatchedBeforeReplacementPublishDeactivatesOldVideoInsteadOfFailingFk() throws Exception {
        String email = uniqueEmail("watch-before-video-publish");
        String token = api.registerStudent(email);
        var published = api.publishedClass(api.adminToken(), "Watch before video publish " + uniqueSuffix());
        api.join(token, published.classId());
        SecurityUserDetails learner = principalFor(email);
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        long studentId = studentProfile(email).getId();
        long originalVideoId = activeVideoId(published.lessonId());
        uploadReplacementVideo(admin, published.lessonId(), "Updated clip");

        String reviewed = lessonEditor.editor(published.lessonId()).revision();
        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> classes.markVideoWatched(learner, published.lessonId(), originalVideoId),
                () -> {
                    lessonEditor.publish(admin, published.lessonId(), reviewed);
                    return null;
                });

        assertThat(jdbc.queryForObject("select active from recorded_lesson_videos where id = ?",
                Boolean.class, originalVideoId)).isFalse();
        assertThat(jdbc.queryForObject("select count(*) from video_progress where student_id = ? and recorded_video_id = ?",
                Long.class, studentId, originalVideoId)).isOne();
        assertThat(activeVideoId(published.lessonId())).isNotEqualTo(originalVideoId);
    }

    /**
     * The other order: publishing locks and deletes an unwatched superseded video while a learner's markVideoWatched
     * waits on the video lock. The learner confirmed the old video, so the replacement must remain unwatched.
     */
    @Test
    void videoWatchedWaitingBehindReplacementPublishLeavesTheNewVideoUnwatched() throws Exception {
        String email = uniqueEmail("watch-after-video-publish");
        String token = api.registerStudent(email);
        var published = api.publishedClass(api.adminToken(), "Watch after video publish " + uniqueSuffix());
        api.join(token, published.classId());
        SecurityUserDetails learner = principalFor(email);
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        long studentId = studentProfile(email).getId();
        long originalVideoId = activeVideoId(published.lessonId());
        uploadReplacementVideo(admin, published.lessonId(), "Replacement clip");

        String reviewed = lessonEditor.editor(published.lessonId()).revision();
        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> lessonEditor.publish(admin, published.lessonId(), reviewed),
                () -> {
                    assertHttpError(() -> classes.markVideoWatched(learner, published.lessonId(), originalVideoId),
                            409, "Reload the lesson to confirm the current video.");
                    return null;
                });

        assertThat(jdbc.queryForObject("select count(*) from recorded_lesson_videos where id = ?",
                Long.class, originalVideoId)).isZero();
        long replacementVideoId = activeVideoId(published.lessonId());
        assertThat(replacementVideoId).isNotEqualTo(originalVideoId);
        assertThat(jdbc.queryForObject("select count(*) from video_progress where student_id = ? and recorded_video_id = ?",
                Long.class, studentId, replacementVideoId)).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"flashcards", "matching", "video", "start", "save", "clear", "submit"})
    void pendingArchivePreventsFurtherLearningWrites(String action) throws Exception {
        String email = uniqueEmail("archive-" + action);
        String token = api.registerStudent(email);
        var published = api.publishedClass(api.adminToken(), "Archiving " + uniqueSuffix());
        api.join(token, published.classId());
        var learner = principalFor(email);
        var admin = principalFor(ADMIN_EMAIL);
        long studentId = studentProfile(email).getId();
        long lessonId = published.lessonId();
        long videoId = activeVideoId(lessonId);
        var steps = classes.lesson(learner, lessonId).activities();
        long flashcards = steps.stream().filter(s -> s.type().equals("FLASHCARDS")).findFirst().orElseThrow().id();
        long matching = steps.stream().filter(s -> s.type().equals("MATCHING")).findFirst().orElseThrow().id();
        boolean existingAttempt = List.of("save", "clear", "submit").contains(action);
        long attemptId = existingAttempt ? api.answerQuiz(token, published.quizId(), true, "hǎo") : 0;
        long questionId = existingAttempt ? quizzes.start(learner, published.quizId()).questions().getFirst().id() : 0;

        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> authoring.archive(admin, published.classId()), () -> {
                    assertHttpError(() -> {
                        switch (action) {
                            case "flashcards" -> activities.complete(learner, "FLASHCARDS", flashcards);
                            case "matching" -> activities.checkMatching(learner, matching, new ClassRequests.MatchingAnswer(List.of()));
                            case "video" -> classes.markVideoWatched(learner, lessonId, videoId);
                            case "start" -> quizzes.start(learner, published.quizId());
                            case "save" -> quizzes.saveAnswer(learner, attemptId, new QuizSubmissionAnswerRequest(questionId, null, "replacement"));
                            case "clear" -> quizzes.clearAnswer(learner, attemptId, questionId);
                            case "submit" -> quizzes.submit(learner, attemptId);
                            default -> throw new AssertionError(action);
                        }
                    }, 409, "This class is archived. You can still open its lessons and your results.");
                    return null;
                });

        assertThat(jdbc.queryForObject("select count(*) from quiz_attempts where student_id = ? and quiz_id = ?",
                Long.class, studentId, published.quizId())).isEqualTo(existingAttempt ? 1L : 0L);
        if (existingAttempt) {
            assertThat(jdbc.queryForObject("select submitted from quiz_attempts where id = ?", Boolean.class, attemptId)).isFalse();
            assertThat(jdbc.queryForObject("select count(*) from quiz_attempt_answers where quiz_attempt_id = ?", Long.class, attemptId)).isEqualTo(5);
        }
        assertThat(jdbc.queryForObject("select count(*) from class_activity_completions where student_id = ? and lesson_id = ?",
                Long.class, studentId, lessonId)).isZero();
        assertThat(jdbc.queryForObject("select count(*) from video_progress where student_id = ? and recorded_video_id = ?",
                Long.class, studentId, videoId)).isZero();
    }

    private long activeVideoId(long lessonId) {
        return jdbc.queryForObject(
                "select id from recorded_lesson_videos where lesson_id = ? and active = true order by sort_order asc, id asc limit 1",
                Long.class, lessonId);
    }

    private void uploadReplacementVideo(SecurityUserDetails admin, long lessonId, String title) {
        MockMultipartFile replacement = new MockMultipartFile(
                "file", "replacement.mp4", "video/mp4", TestUploadFixtures.minimalMp4());
        lessonEditor.saveVideo(admin, lessonId, title, 45, replacement, lessonEditor.editor(lessonId).videoRevision());
    }

    /**
     * Releases the first request when the database shows the second waiting on the learner's lock.
     * Returns the results in request order.
     */
    private <T> List<T> whileTheFirstHoldsTheLock(Supplier<T> first, Supplier<T> second)
            throws Exception {
        AtomicReference<T> firstResult = new AtomicReference<>();
        T secondResult = withRowLock(jdbc, "student_profiles", readCommitted(transactions),
                () -> firstResult.set(first.get()), second::get);
        return List.of(firstResult.get(), secondResult);
    }
}
