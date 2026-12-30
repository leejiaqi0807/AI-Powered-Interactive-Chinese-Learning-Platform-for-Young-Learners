package com.example.aichinese.learn;

import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;

import com.example.aichinese.dto.learn.LessonCompleteRequest;
import com.example.aichinese.dto.learn.PracticeCompleteRequest;
import com.example.aichinese.dto.learn.PracticeItemAnswerRequest;
import com.example.aichinese.dto.learn.QuestionAnswerRequest;
import com.example.aichinese.dto.learn.XpResultResponse;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.PointsTransactionRepository;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.learn.LearnPathService;
import com.example.aichinese.service.learn.PracticeService;
import com.example.aichinese.service.learn.XpService;
import com.example.aichinese.support.ApiIntegrationTest;

class LearningRewardsConcurrencyTests extends ApiIntegrationTest {

    @Autowired
    private LearnPathService learnPathService;

    @Autowired
    private PracticeService practiceService;

    @Autowired
    private XpService xpService;

    @Autowired
    private StudentLearningAccessService accessService;

    @Autowired
    private LearnLessonCompletionRepository completions;

    @Autowired
    private PointsTransactionRepository points;

    @Test
    void logoutStopsADelayedDailyGoalChangeAndAward(@Autowired AuthService auth) throws Exception {
        Learner learner = registerLearner("goal-sign-out");
        var principal = learner.principal();
        int original = learner.profile().getDailyGoalXp();
        // Enough XP today for the lower goal to pay its bonus.
        points.save(award(learner.profile(), LocalDateTime.now(), "TEST_PRACTICE", 1, 10));
        auth.logout(principal);

        assertHttpError(() -> xpService.changeDailyGoal(principal, 10), 401);
        assertThat(studentProfile(principal.getUsername()).getDailyGoalXp()).isEqualTo(original);
        assertThat(jdbc.queryForObject("select count(*) from points_transactions where student_id = ? and source_type = 'DAILY_GOAL'",
                Long.class, learner.profile().getId())).isZero();
    }

    @ParameterizedTest
    @ValueSource(booleans = { false, true })
    void overlappingLessonCompletionsAwardXpOnce(boolean review) throws Exception {
        Learner student = registerLearner("xp-overlap");
        LearnLesson lesson = learnLesson("The four tones · 声调");
        if (review) {
            completions.save(completion(student.profile(), lesson, LocalDateTime.now().minusDays(2)));
        }
        List<QuestionAnswerRequest> answers = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(lesson.getId()).stream()
                .map(question -> new QuestionAnswerRequest(question.getId(), question.getAnswer(), null, false))
                .toList();
        LessonCompleteRequest request = new LessonCompleteRequest(answers);

        assertSerializedOnProfileLock(student.profile(),
                () -> learnPathService.complete(student.principal(), lesson.getId(), request, null).xp());
    }

    @Test
    void overlappingPracticeCompletionsAwardXpOnce() throws Exception {
        Learner student = registerLearner("xp-overlap");
        PracticeActivityContent set = practiceSet(PracticeType.LISTENING, "Asking the Way");
        PracticeCompleteRequest request = listeningCompleteRequest(set);
        String revision = practiceService.set(student.principal(), PracticeType.LISTENING, set.getId()).revision();

        assertSerializedOnProfileLock(student.profile(),
                () -> practiceService.complete(student.principal(), PracticeType.LISTENING, set.getId(), request, null, revision).xp());
    }

    /** Practice reads its set before locking the profile; READ_COMMITTED must still see the first completion. */
    @Test
    void delayedPracticeCompletionAfterPreLockReadAwardsXpOnce() throws Exception {
        Learner student = registerLearner("xp-overlap");
        PracticeActivityContent set = practiceSet(PracticeType.LISTENING, "Asking the Way");
        PracticeCompleteRequest request = listeningCompleteRequest(set);
        String revision = practiceService.set(student.principal(), PracticeType.LISTENING, set.getId()).revision();

        AtomicReference<XpResultResponse> delayedResult = new AtomicReference<>();
        AtomicReference<XpResultResponse> firstResult = new AtomicReference<>();
        withPausedOperation(
                pause -> withAfterMethod(accessService, "requireStudentForSubmission", pause, () -> delayedResult.set(
                        practiceService.complete(student.principal(), PracticeType.LISTENING, set.getId(), request, null, revision).xp())),
                () -> firstResult.set(
                        practiceService.complete(student.principal(), PracticeType.LISTENING, set.getId(), request, null, revision).xp()));

        assertSingleAward(student.profile(), firstResult.get(), delayedResult.get());
    }

    private PracticeCompleteRequest listeningCompleteRequest(PracticeActivityContent set) {
        List<PracticeItemAnswerRequest> answers = practiceCatalog.content(set).items().stream()
                .map(item -> new PracticeItemAnswerRequest(item.key(), item.gradable().answer(), null, false))
                .toList();
        return new PracticeCompleteRequest(answers, null);
    }

    /** Holds the first completion's student_profiles row lock until the competing call blocks on it in InnoDB. */
    private void assertSerializedOnProfileLock(StudentProfile student, Supplier<XpResultResponse> complete) throws Exception {
        AtomicReference<XpResultResponse> firstResult = new AtomicReference<>();
        XpResultResponse waitingResult = withRowLock(jdbc, "student_profiles",
                pause -> withAfterMethod(xpService, "begin", pause, () -> firstResult.set(complete.get())),
                complete::get);

        assertSingleAward(student, firstResult.get(), waitingResult);
    }

    private void assertSingleAward(StudentProfile student, XpResultResponse first, XpResultResponse second) {
        assertThat(first.xpEarned()).isPositive();
        assertThat(second.xpEarned()).isZero();
        assertThat(second.bonusXp()).isZero();
        assertThat(second.todayXp()).isEqualTo(first.todayXp());
        int expectedTotal = first.xpEarned() + first.bonusXp();
        assertThat(jdbc.queryForObject("select total_points from student_profiles where id = ?",
                Integer.class, student.getId())).isEqualTo(expectedTotal);
        assertThat(jdbc.queryForObject("select count(*) from points_transactions where student_id = ? and source_type <> 'DAILY_GOAL'",
                Long.class, student.getId())).isEqualTo(1L);
    }
}
