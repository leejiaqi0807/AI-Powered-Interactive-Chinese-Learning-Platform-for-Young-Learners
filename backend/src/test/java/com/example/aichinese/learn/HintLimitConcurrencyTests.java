package com.example.aichinese.learn;

import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.function.Function;
import java.util.function.Supplier;

import org.junit.jupiter.api.AutoClose;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;

import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.dto.learn.LessonPlayResponse;
import com.example.aichinese.dto.learn.MistakeReviewCompleteRequest;
import com.example.aichinese.dto.learn.PracticeSetResponse;
import com.example.aichinese.dto.learn.QuestionAnswerRequest;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnQuestion;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.learn.LearnPathService;
import com.example.aichinese.service.learn.MistakeService;
import com.example.aichinese.service.learn.PracticeCatalog;
import com.example.aichinese.service.learn.PracticeService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.ConcurrentTransactions;

/**
 * A student's hint requests are serialised on their profile row: two requests at once for different items of one run
 * cannot both read a count under the level's hints per set. The earlier request holds its transaction open after its
 * hint was given; the later one must wait for it, then see its hint and be refused.
 */
class HintLimitConcurrencyTests extends ApiIntegrationTest {

    @Autowired
    private LearnPathService learnPathService;

    @Autowired
    private PracticeService practiceService;

    @Autowired
    private MistakeService mistakeService;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @AutoClose
    private HintRules rules;
    private StudentProfile student;
    private SecurityUserDetails principal;

    @BeforeEach
    void oneHintASet() throws Exception {
        rules = HintRules.saved(mockMvc, api);
        rules.setHsk1(1);
        Learner learner = registerLearner("hint-race");
        student = learner.profile();
        principal = learner.principal();
    }

    @Test
    void twoLessonHintsAtOnceStayWithinTheHintsPerSet() throws Exception {
        LearnLesson lesson = learnLesson("The four tones · 声调");
        List<LearnQuestion> questions = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(lesson.getId());
        LessonPlayResponse run = learnPathService.lesson(principal, lesson.getId());
        Function<LearnQuestion, HintDto.QuestionRequest> request = question ->
                new HintDto.QuestionRequest(question.getId(), run.runStartedAt(), run.runSignature());

        race(() -> learnPathService.hint(principal, lesson.getId(), request.apply(questions.get(0))),
                () -> learnPathService.hint(principal, lesson.getId(), request.apply(questions.get(1))));

        assertThat(hintedItems("LESSON#" + lesson.getId() + "#%")).isEqualTo(1);
    }

    @Test
    void aHintWaitingForReviewCompletionCannotSpendTheRunAllowanceOnAClearedMistake() throws Exception {
        LearnLesson lesson = learnLesson("The four tones · 声调");
        var questions = learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(lesson.getId());
        for (LearnQuestion question : questions.subList(0, 2)) {
            learnPathService.check(principal, lesson.getId(), new QuestionAnswerRequest(question.getId(), "wrong"), null);
        }
        var run = mistakeService.review(principal, null, null);
        Long first = run.questions().getFirst().id();
        Long second = run.questions().getLast().id();
        var answer = new QuestionAnswerRequest(first, questions.getFirst().getAnswer(), 1);
        var finish = new MistakeReviewCompleteRequest(List.of(answer));
        var hint = new HintDto.QuestionRequest(first, run.runStartedAt(), run.runSignature(), 1);

        assertHttpError(() -> withRowLock(jdbc, "student_profiles", ConcurrentTransactions.readCommitted(transactionManager),
                () -> assertThat(mistakeService.completeReview(principal, finish, null).cleared()).isOne(),
                () -> mistakeService.hint(principal, hint)), 404, "This item is no longer on your Revision list.");
        assertThat(hintedItems("MISTAKES#%")).isZero();
        assertThat(mistakeService.hint(principal,
                new HintDto.QuestionRequest(second, run.runStartedAt(), run.runSignature(), 1))).isNotNull();
    }

    @Test
    void twoPracticeHintsAtOnceStayWithinTheHintsPerSet() throws Exception {
        PracticeActivityContent set = practiceSet(PracticeType.LISTENING, "Asking the Way");
        List<PracticeCatalog.Item> items = practiceCatalog.content(set).items();
        PracticeSetResponse run = practiceService.set(principal, PracticeType.LISTENING, set.getId());
        Function<PracticeCatalog.Item, HintDto.Request> request = item ->
                new HintDto.Request(item.key(), run.runStartedAt(), run.runSignature());

        race(() -> practiceService.hint(principal, PracticeType.LISTENING, set.getId(), request.apply(items.get(0)), run.revision()),
                () -> practiceService.hint(principal, PracticeType.LISTENING, set.getId(), request.apply(items.get(1)), run.revision()));

        assertThat(hintedItems("PRACTICE#LISTENING#" + set.getId() + "#%")).isEqualTo(1);
    }

    /**
     * The earlier hint is given and its transaction kept open; the later one starts meanwhile. With the student's
     * row locked the later one waits until the earlier commits, then counts its hint and is refused; without the lock
     * it would count none and be given too.
     */
    private void race(Supplier<HintDto.Step> earlier, Supplier<HintDto.Step> later) {
        var transaction = ConcurrentTransactions.readCommitted(transactionManager);
        assertHttpError(
                () -> withRowLock(jdbc, "student_profiles", transaction, () -> assertThat(earlier.get()).isNotNull(), later::get),
                400, "There are no hints left in this set.");
    }

    /** The different items of the student's run that got a hint. */
    private long hintedItems(String setRefPrefix) {
        return jdbc.queryForObject(
                "select count(distinct item_ref) from served_hints where student_id = ? and item_ref like ?",
                Long.class, student.getId(), setRefPrefix);
    }

}
