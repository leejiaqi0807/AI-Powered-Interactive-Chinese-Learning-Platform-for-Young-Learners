package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.learn.AnswerCheckResponse;
import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.dto.learn.MistakeListResponse;
import com.example.aichinese.dto.learn.MistakeReviewCompleteRequest;
import com.example.aichinese.dto.learn.MistakeReviewCompleteResponse;
import com.example.aichinese.dto.learn.MistakeReviewResponse;
import com.example.aichinese.dto.learn.QuestionAnswerRequest;
import com.example.aichinese.dto.learn.QuestionResponse;
import com.example.aichinese.entity.LearningMistake;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.MistakeSource;
import com.example.aichinese.repository.LearningMistakeRepository;
import com.example.aichinese.repository.LearningMistakeRepository.SourceCount;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.RewardRules;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * Mistakes from Learn and Practice: recorded when a check finds a wrong answer, listed on the Mistakes tab and cleared
 * by the Mistakes review. A review clears the mistakes answered right and earns +10 XP once a day.
 */
@Service
@RequiredArgsConstructor
public class MistakeService {

    /** Questions in one review. */
    private static final int REVIEW_SIZE = 20;
    private static final Sort LIST_ORDER = Sort.by("sureWrong", "lastWrongAt", "id").descending();
    private static final Sort REVIEW_ORDER = Sort.by(Sort.Order.asc("lastReviewedAt"), Sort.Order.desc("sureWrong"),
            Sort.Order.asc("lastWrongAt"), Sort.Order.asc("id"));
    /**
     * What a review's run is signed for, and its served hints are recorded under with the mistake id
     * ({@code MISTAKES#78}).
     */
    private static final String REVIEW_HINT_REF = "MISTAKES#";

    private final LearningMistakeRepository mistakeRepository;
    private final XpService xpService;
    private final LearnClock clock;
    private final HintPolicyService hintPolicyService;
    private final StudentLearningAccessService accessService;
    private final OperationReceipts receipts;

    /**
     * Keeps a wrong answer for review. The same item answered wrong again updates its waiting row, or reopens it when
     * it was cleared before. {@code sure} (the student said "Sure") puts the mistake at the top of the list. Returns
     * the saved row, which the demo data dates back. The requests that call this run read committed (the check and
     * complete endpoints): the locked lookup of a missing row then locks no index gap, which another learner's first
     * mistake could share, so two learners' first mistakes cannot block or deadlock each other.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LearningMistake record(
            StudentProfile student,
            MistakeSource source,
            String itemRef,
            String sourceTitle,
            GradableItem item,
            String yourAnswer,
            boolean sure) {
        // A first mistake has no row to lock. Serialize its creation with this learner's other answers and reviews.
        StudentProfile locked = accessService.lockProfile(student);
        return recordLocked(locked, source, itemRef, sourceTitle, item, yourAnswer, sure);
    }

    /** Records a mistake when the caller already holds {@code locked}'s profile lock in a READ_COMMITTED transaction. */
    @Transactional(propagation = Propagation.MANDATORY)
    LearningMistake recordLocked(
            StudentProfile locked,
            MistakeSource source,
            String itemRef,
            String sourceTitle,
            GradableItem item,
            String yourAnswer,
            boolean sure) {
        LocalDateTime now = clock.serverNow();
        LearningMistake mistake = mistakeRepository.findLockedByStudentIdAndItemRef(locked.getId(), itemRef)
                .orElse(null);
        LearningMistake updated = populateMistake(mistake, locked, source, itemRef, sourceTitle, item,
                yourAnswer, sure, false, now);
        return mistake == null ? mistakeRepository.save(updated) : updated;
    }

    private static LearningMistake populateMistake(
            LearningMistake existing,
            StudentProfile locked,
            MistakeSource source,
            String itemRef,
            String sourceTitle,
            GradableItem item,
            String yourAnswer,
            boolean sure,
            boolean stillLearning,
            LocalDateTime now) {
        LearningMistake mistake = existing;
        if (mistake == null) {
            mistake = new LearningMistake();
            mistake.setStudent(locked);
            mistake.setItemRef(itemRef);
        } else {
            mistake.setWrongCount(mistake.getWrongCount() + 1);
        }
        mistake.setMistakeSource(source);
        mistake.setSourceTitle(sourceTitle);
        mistake.setAnswerKind(item.answerKind());
        mistake.setQuestionKind(item.type());
        mistake.setPrompt(item.prompt());
        mistake.setHanzi(item.hanzi());
        mistake.setPinyin(item.pinyin());
        mistake.setMeaning(item.meaning());
        mistake.setAudioText(item.audioText());
        mistake.setChoices(item.choicesJson());
        mistake.setAnswer(item.answer());
        mistake.setExplanation(item.explanation());
        mistake.setYourAnswer(TextUtils.trimToNull(yourAnswer));
        mistake.setSureWrong(sure);
        mistake.setStillLearning(stillLearning);
        mistake.setLastWrongAt(now);
        mistake.setLastReviewedAt(null);
        mistake.setClearedAt(null);
        return mistake;
    }

    /** A wrong pair or a card still being learned (no answer). */
    record PracticeMistake(GradableItem question, String answer) {
    }

    /** Reopen existing items under the learner lock and insert only new ones, in set order. */
    @Transactional(propagation = Propagation.MANDATORY)
    void recordPracticeBatchLocked(
            StudentProfile lockedStudent, String sourceTitle, Map<String, PracticeMistake> mistakes) {
        if (mistakes.isEmpty()) {
            return;
        }
        LocalDateTime now = clock.serverNow();
        Map<String, LearningMistake> existingByRef = mistakeRepository
                .findLockedByStudentIdAndItemRefIn(lockedStudent.getId(), mistakes.keySet()).stream()
                .collect(Collectors.toMap(LearningMistake::getItemRef, Function.identity()));
        List<LearningMistake> created = new ArrayList<>();
        for (var entry : mistakes.entrySet()) {
            LearningMistake existing = existingByRef.get(entry.getKey());
            PracticeMistake item = entry.getValue();
            LearningMistake updated = populateMistake(existing, lockedStudent, MistakeSource.PRACTICE, entry.getKey(),
                    sourceTitle, item.question(), item.answer(), false, item.answer() == null, now);
            if (existing == null) {
                created.add(updated);
            }
        }
        if (!created.isEmpty()) {
            mistakeRepository.saveAll(created);
        }
    }

    /** A page of waiting mistakes. The counts cover all pages, including the other source. */
    @Transactional(readOnly = true)
    public MistakeListResponse list(SecurityUserDetails currentUser, MistakeSource source, int page, int size) {
        StudentProfile student = accessService.requireStudent(currentUser);
        PageRequest pageable = PaginationUtils.pageRequest(page, size).withSort(LIST_ORDER);
        Map<MistakeSource, Long> counts = waitingCounts(student);
        long learn = counts.getOrDefault(MistakeSource.LEARN, 0L);
        long practice = counts.getOrDefault(MistakeSource.PRACTICE, 0L);
        long all = learn + practice;
        long total = source == null ? all : counts.getOrDefault(source, 0L);
        List<LearningMistake> rows = pageable.getOffset() >= total || pageable.getOffset() > Integer.MAX_VALUE
                ? List.of() : mistakeRepository.findWaiting(student.getId(), source, pageable);
        return new MistakeListResponse(
                new PageResponse<>(rows.stream().map(MistakeService::toRow).toList(), pageable.getPageNumber(),
                        pageable.getPageSize(), total),
                all, learn, practice);
    }

    private Map<MistakeSource, Long> waitingCounts(StudentProfile student) {
        return mistakeRepository.countWaitingBySource(student.getId()).stream()
                .collect(Collectors.toMap(SourceCount::getSource, SourceCount::getTotal));
    }

    @Transactional(readOnly = true)
    public MistakeReviewResponse review(SecurityUserDetails currentUser, MistakeSource source, Long mistakeId) {
        StudentProfile student = accessService.requireStudent(currentUser);
        // An unavailable selection must never silently start a different review.
        List<LearningMistake> mistakes = mistakeId == null
                ? mistakeRepository.findWaiting(student.getId(), source, PageRequest.of(0, REVIEW_SIZE, REVIEW_ORDER))
                : mistakeRepository.findByIdAndStudentIdAndClearedAtIsNull(mistakeId, student.getId())
                        .filter(row -> source == null || row.getMistakeSource() == source).stream().toList();
        HintPolicyService.Run run = hintPolicyService.startRun(student, REVIEW_HINT_REF);
        List<QuestionResponse> questions = new ArrayList<>(mistakes.size());
        List<MistakeReviewResponse.ReviewContext> context = new ArrayList<>(mistakes.size());
        for (LearningMistake mistake : mistakes) {
            GradableItem item = gradable(mistake);
            questions.add(item.view(mistake.getId()));
            context.add(new MistakeReviewResponse.ReviewContext(
                    mistake.getSourceTitle(), mistake.getMistakeSource() == MistakeSource.LEARN,
                    item.shown(mistake.getYourAnswer()), mistake.isStillLearning(), mistake.getWrongCount()));
        }
        return new MistakeReviewResponse(questions, context, run.startedAt(), run.signature());
    }

    /** Instant feedback in the review; nothing is cleared until the review is finished. */
    @Transactional(readOnly = true)
    public AnswerCheckResponse check(SecurityUserDetails currentUser, QuestionAnswerRequest answer) {
        StudentProfile student = accessService.requireStudent(currentUser);
        return gradable(waitingMistake(student, answer.questionId(), answer.expectedWrongCount())).check(answer.answer());
    }

    /**
     * The one hint for a waiting mistake, as much as the student's level gives and held to its hints per set for the
     * review the server started when it was read ({@code runStartedAt}, signed). Hints never change what a review
     * clears or pays.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public HintDto.Step hint(SecurityUserDetails currentUser, HintDto.QuestionRequest request) {
        StudentProfile student = accessService.requireStudent(currentUser);
        hintPolicyService.requireHintsOn(student);
        LearningMistake mistake = waitingMistake(student, request.questionId(), request.expectedWrongCount());
        return hintPolicyService.hintInRun(student, REVIEW_HINT_REF, REVIEW_HINT_REF + mistake.getId(),
                new HintPolicyService.Run(request.runStartedAt(), request.runSignature()),
                HintBuilder.ladder(gradable(mistake)));
    }

    /**
     * Clears every mistake answered right; +10 XP once a day when at least one was cleared. A mistake answered wrong
     * again stays waiting with that answer as its last one, as a wrong answer in a lesson or set records it; a skipped
     * one keeps its answer and wrong count. Only a completed review rotates the batch to the back of the queue.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public MistakeReviewCompleteResponse completeReview(
            SecurityUserDetails currentUser, MistakeReviewCompleteRequest request, UUID operationId) {
        StudentProfile student = accessService.requireStudentForSubmission(currentUser, operationId);
        return receipts.run(operationId, currentUser.getUserId(), List.of("mistakes.complete", request),
                MistakeReviewCompleteResponse.class, () -> completeReview(student, request));
    }

    private MistakeReviewCompleteResponse completeReview(StudentProfile student, MistakeReviewCompleteRequest request) {
        Map<Long, QuestionAnswerRequest> answers =
                LearnAnswers.firstAnswers(request.answers(), QuestionAnswerRequest::questionId, Function.identity());
        XpService.XpSession session = xpService.begin(student);
        LocalDateTime now = session.sessionTimestamp();
        List<LearningMistake> mistakes = mistakeRepository.findLockedWaitingByStudentIdAndIdIn(
                session.student().getId(), answers.keySet());
        int cleared = 0;
        int changedCount = 0;
        for (LearningMistake mistake : mistakes) {
            // Leave a newer attempt for its own review, without losing progress on the rest of this batch.
            QuestionAnswerRequest answer = answers.get(mistake.getId());
            String given = answer.answer();
            if (changed(mistake, answer.expectedWrongCount())) {
                if (given != null) changedCount++;
                continue;
            }
            mistake.setLastReviewedAt(now);
            if (given == null) {
                continue;
            }
            if (LearnAnswers.isCorrect(mistake.getQuestionKind(), mistake.getAnswer(), given)) {
                mistake.setClearedAt(now);
                cleared++;
            } else {
                mistake.setYourAnswer(given);
                mistake.setStillLearning(false);
                mistake.setWrongCount(mistake.getWrongCount() + 1);
                mistake.setLastWrongAt(now);
            }
        }
        if (cleared > 0) {
            session.award(XpService.SOURCE_MISTAKES_REVIEW, session.sessionDay().toEpochDay(),
                    RewardRules.MISTAKES_REVIEW_XP, "Mistakes review");
        }
        var counts = waitingCounts(session.student());
        long learn = counts.getOrDefault(MistakeSource.LEARN, 0L);
        long practice = counts.getOrDefault(MistakeSource.PRACTICE, 0L);
        return new MistakeReviewCompleteResponse(cleared, learn + practice, learn, practice, changedCount, session.finish());
    }

    private LearningMistake waitingMistake(StudentProfile student, Long mistakeId, Integer expectedWrongCount) {
        LearningMistake mistake = mistakeRepository.findByIdAndStudentIdAndClearedAtIsNull(mistakeId, student.getId())
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "This mistake is not on your list any more."));
        if (changed(mistake, expectedWrongCount)) {
            throw new ResponseStatusException(CONFLICT, "This mistake changed. Reload your mistakes to continue.");
        }
        return mistake;
    }

    private static boolean changed(LearningMistake mistake, Integer expectedWrongCount) {
        return expectedWrongCount != null && !expectedWrongCount.equals(mistake.getWrongCount());
    }

    static GradableItem gradable(LearningMistake mistake) {
        return GradableItem.stored(
                mistake.getAnswerKind(),
                mistake.getQuestionKind(),
                mistake.getPrompt(),
                mistake.getHanzi(),
                mistake.getPinyin(),
                mistake.getMeaning(),
                mistake.getAudioText(),
                mistake.getChoices(),
                mistake.getAnswer(),
                mistake.getExplanation());
    }

    /** Both answers read as the lesson verdict shows them ({@link GradableItem#shown}). */
    private static MistakeListResponse.Row toRow(LearningMistake mistake) {
        return new MistakeListResponse.Row(
                mistake.getId(),
                mistake.getMistakeSource(),
                mistake.getQuestionKind(),
                mistake.getPrompt(),
                mistake.getHanzi(),
                mistake.getMeaning(),
                GradableItem.shown(mistake.getAnswerKind(), mistake.getHanzi(), mistake.getYourAnswer()),
                GradableItem.shown(mistake.getAnswerKind(), mistake.getHanzi(), mistake.getAnswer()),
                mistake.isSureWrong(),
                mistake.isStillLearning());
    }
}
