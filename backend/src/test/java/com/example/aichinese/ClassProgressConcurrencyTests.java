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
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.PlatformTransactionManager;

import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses.QuizResult;
import com.example.aichinese.entity.enums.RewardBadge;
import com.example.aichinese.repository.StudentBadgeRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.classes.ClassAuthoringService;
import com.example.aichinese.service.classes.ClassQuizService;
import com.example.aichinese.service.classes.LessonEditorService;
import com.example.aichinese.service.classes.StudentClassActivityService;
import com.example.aichinese.service.classes.StudentClassService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.TestUploadFixtures;

/**
 * A learner's class request that overlaps with another one of the same learner, or with an admin who archives or
 * publishes. The first request holds its transaction open, so the second must wait for the learner's row
 * ({@code student_profiles}) or the class's ({@code course_packages}) and check again what the first one changed.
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
    private StudentLearningAccessService studentAccess;

    @Autowired
    private StudentBadgeRepository studentBadgeRepository;

    @Autowired
    private PlatformTransactionManager transactions;

    @Test
    void aJoinWithoutAReceiptStillWaitsForLogoutAndRejectsAnEndedSession(@Autowired AuthService auth) throws Exception {
        Learner student = registerLearner("class-join-sign-out");
        var learner = student.principal();
        long classId = api.publishedClass(api.adminToken(), "Signed out during join " + uniqueSuffix()).classId();

        withRowLock(jdbc, "users", readCommitted(transactions), () -> auth.logout(learner), () -> {
            assertHttpError(() -> classes.join(learner, classId, null), 401);
            return null;
        });
        assertThat(jdbc.queryForObject("select count(*) from class_enrolments where student_id = ? and course_package_id = ?",
                Long.class, student.profile().getId(), classId)).isZero();
    }

    @Test
    void aSignedOutEditorCannotChangeADraftOrAddAUnit(@Autowired AuthService auth) throws Exception {
        String token = api.adminToken();
        long classId = api.draftClass(token, "Draft before logout " + uniqueSuffix());
        var editor = principalFor(ADMIN_EMAIL);
        var first = new ClassRequests.UnitTitle("First unit");
        UUID saved = UUID.randomUUID();
        long unitId = authoring.addUnit(editor, classId, first, saved).units().getFirst().id();
        long lesson = api.draftLesson(token, unitId, "Original title");
        auth.logout(editor);

        var edit = new ClassRequests.LessonContent("Changed", null, List.of());
        assertHttpError(() -> lessonEditor.saveContent(editor, lesson, null, edit), 401);
        assertHttpError(() -> lessonEditor.removeVideo(editor, lesson, null), 401);
        assertHttpError(() -> lessonEditor.discardRevision(editor, lesson, null), 401);
        // The session check precedes both replaying an earlier receipt and applying a new change.
        assertHttpError(() -> authoring.addUnit(editor, classId, first, saved), 401);
        assertHttpError(() -> authoring.addUnit(editor, classId, new ClassRequests.UnitTitle("Second"), UUID.randomUUID()), 401);
        assertThat(lessonEditor.editor(lesson).title()).isEqualTo("Original title");
        assertThat(authoring.classPage(classId).units()).hasSize(1);
    }

    @Test
    void concurrentFirstJoinsAndFirstVideoViewsEachKeepOneRecord() throws Exception {
        Learner student = registerLearner("class-first-join-watch");
        var published = api.publishedClass(api.adminToken(), "First join and view " + uniqueSuffix());
        var learner = student.principal();
        long studentId = student.profile().getId();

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
        Learner student = registerLearner("student-join-during-class-archive");
        long classId = api.publishedClass(api.adminToken(), "Archive during join " + uniqueSuffix()).classId();
        var admin = principalFor(ADMIN_EMAIL);

        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> authoring.archive(admin, classId, null),
                () -> {
                    assertHttpError(() -> classes.join(student.principal(), classId, null), 404);
                    return null;
                });
        assertThat(jdbc.queryForObject("select count(*) from class_enrolments where student_id = ? and course_package_id = ?",
                Long.class, student.profile().getId(), classId)).isZero();
    }

    @Test
    void activityCompletionWaitsForAnArchiveAndLeavesNoProgress() throws Exception {
        var learner = registerLearner("activity-during-archive").principal();
        var published = api.publishedClass(api.adminToken(), "Archive during activity " + uniqueSuffix());
        classes.join(learner, published.classId(), null);
        var admin = principalFor(ADMIN_EMAIL);
        var flashcards = classes.lesson(learner, published.lessonId()).activities().getFirst();

        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> authoring.archive(admin, published.classId(), null),
                () -> {
                    assertHttpError(() -> activities.complete(learner, flashcards.type(), flashcards.id(), null, null),
                            409, "This class is archived. You can still open its lessons and your results.");
                    return null;
                });
        assertThat(classes.lesson(learner, published.lessonId()).stepsDone()).isZero();
    }

    @Test
    void submissionWaitsForALessonArchiveAndResumesWithSavedAnswersAfterRestore() throws Exception {
        String email = uniqueEmail("quiz-during-archive");
        String token = api.registerStudent(email);
        var published = api.publishedClass(api.adminToken(), "Archive during quiz " + uniqueSuffix());
        long attemptId = api.answerQuiz(token, published.quizId(), true, "hǎo");
        var learner = principalFor(email);
        var admin = principalFor(ADMIN_EMAIL);

        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> lessonEditor.archive(admin, published.lessonId(), null),
                () -> {
                    assertHttpError(() -> quizzes.submit(learner, attemptId, null), 409,
                            "This lesson is no longer available. Your progress is kept.");
                    return null;
                });
        lessonEditor.restore(admin, published.lessonId(), null);
        var resumed = quizzes.start(learner, published.quizId());
        assertThat(resumed.attemptId()).isEqualTo(attemptId);
        assertThat(resumed.answers()).hasSize(5);
    }

    @Test
    void activityCompletionWaitingForALeaveMustRecheckEnrolment() throws Exception {
        Learner student = registerLearner("leave-during-activity");
        var learner = student.principal();
        long studentId = student.profile().getId();
        var published = api.publishedClass(api.adminToken(), "Leave during activity " + uniqueSuffix());
        classes.join(learner, published.classId(), null);
        var flashcards = classes.lesson(learner, published.lessonId()).activities().getFirst();

        withRowLock(jdbc, "student_profiles", readCommitted(transactions),
                () -> classes.leave(learner, published.classId(), null),
                () -> {
                    assertHttpError(() -> activities.complete(learner, flashcards.type(), flashcards.id(), null, null),
                            409, "Join this class to open its lessons.");
                    return null;
                });

        assertThat(classes.classPage(learner, published.classId()).joined()).isFalse();
        assertThat(jdbc.queryForObject("select count(*) from class_activity_completions where student_id = ? and lesson_id = ?",
                Long.class, studentId, published.lessonId())).isZero();
        assertThat(jdbc.queryForObject("select count(*) from lesson_progress where student_id = ? and lesson_id = ?",
                Long.class, studentId, published.lessonId())).isZero();
    }

    /**
     * Lessons, Practice and reviews lock the account before the learner. A class submission that took the two rows the
     * other way round could deadlock with one of those from another tab.
     */
    @Test
    void classSubmissionsLockTheAccountBeforeTheLearnerLikeEveryOtherSubmission() throws Exception {
        var learner = registerLearner("class-lock-order").principal();
        var published = api.publishedClass(api.adminToken(), "Lock order " + uniqueSuffix());

        whileAnotherSubmissionHoldsTheAccount(learner, () -> classes.join(learner, published.classId(), UUID.randomUUID()));
        var flashcards = classes.lesson(learner, published.lessonId()).activities().getFirst();
        String revision = activities.play(learner, flashcards.type(), flashcards.id()).revision();
        whileAnotherSubmissionHoldsTheAccount(learner, () -> activities.complete(
                learner, flashcards.type(), flashcards.id(), revision, UUID.randomUUID()));

        assertThat(classes.lesson(learner, published.lessonId()).stepsDone()).isOne();
    }

    @Test
    void anAttemptSubmittedTwiceAtOnceIsSubmittedOnce() throws Exception {
        String email = uniqueEmail("quiz-double-submit");
        String learnerToken = api.registerStudent(email);
        long quizId = api.publishedClass(api.adminToken(), "Double submit " + uniqueSuffix()).quizId();
        long attemptId = api.answerQuiz(learnerToken, quizId, true, "hǎo");
        SecurityUserDetails learner = principalFor(email);

        List<QuizResult> results = whileTheFirstHoldsTheLock(
                () -> quizzes.submit(learner, attemptId, null), () -> quizzes.submit(learner, attemptId, null));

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
                () -> quizzes.submit(learner, firstAttempt, null), () -> quizzes.submit(learner, secondAttempt, null));

        assertThat(results).extracting(QuizResult::percent).containsOnly(100);
        assertThat(studentBadgeRepository.existsByStudentIdAndBadgeName(
                studentProfile(email).getId(), RewardBadge.QUIZ_STAR.badgeName())).isTrue();
    }

    /**
     * Watching takes a shared class lock while publishing takes a write lock before deciding whether
     * to delete or deactivate the superseded video. When the learner locks first, publishing waits, observes the new
     * progress row, and deactivates the old video instead of failing on the foreign key.
     */
    @Test
    void videoWatchedBeforeReplacementPublishDeactivatesOldVideoInsteadOfFailingFk() throws Exception {
        Learner student = registerLearner("watch-before-video-publish");
        var learner = student.principal();
        long studentId = student.profile().getId();
        var published = api.publishedClass(api.adminToken(), "Watch before video publish " + uniqueSuffix());
        classes.join(learner, published.classId(), null);
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        long originalVideoId = activeVideoId(published.lessonId());
        uploadReplacementVideo(admin, published.lessonId(), "Updated clip");

        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> classes.markVideoWatched(learner, published.lessonId(), originalVideoId),
                () -> {
                    lessonEditor.publish(admin, published.lessonId(), null);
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
     * waits on the class lock. The learner confirmed the old video, so the replacement must remain unwatched.
     */
    @Test
    void videoWatchedWaitingBehindReplacementPublishLeavesTheNewVideoUnwatched() throws Exception {
        Learner student = registerLearner("watch-after-video-publish");
        var learner = student.principal();
        long studentId = student.profile().getId();
        var published = api.publishedClass(api.adminToken(), "Watch after video publish " + uniqueSuffix());
        classes.join(learner, published.classId(), null);
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        long originalVideoId = activeVideoId(published.lessonId());
        uploadReplacementVideo(admin, published.lessonId(), "Replacement clip");

        withRowLock(jdbc, "course_packages", readCommitted(transactions),
                () -> lessonEditor.publish(admin, published.lessonId(), null),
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

    private long activeVideoId(long lessonId) {
        return jdbc.queryForObject(
                "select id from recorded_lesson_videos where lesson_id = ? and active = true",
                Long.class, lessonId);
    }

    private void uploadReplacementVideo(SecurityUserDetails admin, long lessonId, String title) {
        MockMultipartFile replacement = new MockMultipartFile(
                "file", "replacement.mp4", "video/mp4", TestUploadFixtures.minimalMp4());
        lessonEditor.saveVideo(admin, null, lessonId, null, title, 45, replacement);
    }

    /** The other submission goes on to the learner's lock once the database shows {@code submission} waiting. */
    private void whileAnotherSubmissionHoldsTheAccount(SecurityUserDetails learner, Callable<?> submission) throws Exception {
        withRowLock(jdbc, "users", pause -> readCommitted(transactions).executeWithoutResult(status -> {
            var student = studentAccess.requireStudentForSubmission(learner, UUID.randomUUID());
            pause.run();
            studentAccess.lockProfile(student);
        }), submission);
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
