package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.learn.AnswerCheckResponse;
import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.dto.learn.MatchingCheckDto;
import com.example.aichinese.dto.learn.PracticeCompleteRequest;
import com.example.aichinese.dto.learn.PracticeCompleteResponse;
import com.example.aichinese.dto.learn.PracticeItemAnswerRequest;
import com.example.aichinese.dto.learn.PracticeItemDto;
import com.example.aichinese.dto.learn.PracticeSetResponse;
import com.example.aichinese.dto.learn.PracticeSetsResponse;
import com.example.aichinese.dto.learn.TypingCandidatesDto;
import com.example.aichinese.entity.PracticeAnswer;
import com.example.aichinese.entity.PracticeCompletion;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.AnswerConfidence;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.MistakeSource;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.PracticeAnswerRepository;
import com.example.aichinese.repository.PracticeAnswerRepository.ItemTime;
import com.example.aichinese.repository.PracticeCompletionRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.learn.MistakeService.PracticeMistake;
import com.example.aichinese.service.learn.PracticeCatalog.Item;
import com.example.aichinese.service.learn.PracticeCatalog.SetContent;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * Practice for students: the published sets per type, a set to play (no answers), instant checks (a wrong answer
 * becomes a mistake) and finished runs. A set's XP is paid the first time every item is right, a flashcard set's the
 * first time it is reviewed; a flashcard marked "Still learning" becomes a mistake.
 */
@Service
@RequiredArgsConstructor
public class PracticeService {

    /** A flashcard's ratings, sent as its answer when the set is finished. */
    private static final String GOT_IT = "GOT_IT";
    private static final String STILL_LEARNING = "STILL_LEARNING";
    /** What Practice's served hints are recorded under, before the item's mistake key. */
    private static final String HINT_REF = "PRACTICE#";

    private final PracticeCatalog catalog;
    private final OperationReceipts receipts;
    private final PracticeSetDirectory directory;
    private final PracticeCompletionRepository completionRepository;
    private final PracticeAnswerRepository answerRepository;
    private final MistakeService mistakeService;
    private final XpService xpService;
    private final HintPolicyService hintPolicyService;
    private final StudentLearningAccessService accessService;
    private final LearnClock clock;

    /** In list order (by level), so the set the page opens first and the next set offered follow the list shown. */
    @Transactional(readOnly = true)
    public PracticeSetsResponse sets(SecurityUserDetails currentUser, PracticeType type) {
        StudentProfile student = accessService.requireStudent(currentUser);
        return new PracticeSetsResponse(directory.studentSets(type, student.getId()));
    }

    @Transactional(readOnly = true)
    public PracticeSetResponse set(SecurityUserDetails currentUser, PracticeType type, Long id) {
        StudentProfile student = accessService.requireStudent(currentUser);
        PracticeActivityContent set = published(type, id, null, false);
        SetContent content = catalog.content(set);
        List<String> matchingChoices = type == PracticeType.MATCHING
                ? PracticeCatalog.shuffled(content.items().stream().map(item -> item.data().meaning()).toList(), set.getId())
                : List.of();
        HintPolicyService.Run run = hintPolicyService.startRun(student, hintScope(type, set));
        return new PracticeSetResponse(
                set.getId(),
                type,
                set.getLearningStage(),
                set.getXpReward(),
                completionRepository.hasSuccessfulRun(student.getId(), type, id),
                content.items().stream().map(item -> view(type, item)).toList(),
                matchingChoices,
                content.strokeCount(),
                content.characterStrokes(),
                run.startedAt(),
                run.signature(),
                revision(set));
    }

    /**
     * Instant feedback on one answer; a wrong answer is kept as a mistake, at the top of the list when the student
     * said "Sure". Every check is logged with its confidence and whether a hint came first, for the Progress page. A
     * hint counts when the server gave it for the item since its last checked answer (each appearance of an item is
     * answered once), whatever the request says: an answer after a hint counts as a guess. A hint the student opened in a run
     * left before answering still counts for the item's next answer. A Listening skip whose audio did not play
     * ({@link #isUncountedSkip}) only shows the answer: no mistake and nothing logged, so it is like an
     * item left unanswered (a hint opened for it counts for its next answer).
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AnswerCheckResponse check(
            SecurityUserDetails currentUser, PracticeType type, Long id, PracticeItemAnswerRequest answer,
            UUID operationId, String expectedRevision) {
        StudentProfile student = accessService.requireStudentForSubmission(currentUser, operationId);
        return receipts.run(operationId, currentUser.getUserId(), List.of("practice.check", type, id, answer),
                AnswerCheckResponse.class, () -> check(student, type, published(type, id, expectedRevision, true), answer));
    }

    private AnswerCheckResponse check(StudentProfile student, PracticeType type, PracticeActivityContent set,
            PracticeItemAnswerRequest answer) {
        if (type == PracticeType.FLASHCARDS || type == PracticeType.TRACING) {
            throw new ResponseStatusException(BAD_REQUEST, "This activity has no answers to check.");
        }
        Item item = item(catalog.content(set), answer.itemKey());
        GradableItem question = item.gradable();
        if (isUncountedSkip(type, answer)) {
            return question.check(answer.answer());
        }
        // Serialize with PracticeService.hint() on the student row so an earlier hint cannot race with this check.
        StudentProfile locked = accessService.lockProfile(student);
        String itemRef = mistakeRef(type, set, item);
        PracticeAnswer logged = newAnswer(locked, type, itemRef, latestEvents(locked, List.of(itemRef)));
        AnswerConfidence confidence = type.asksConfidence() ? confidenceAfter(answer, logged.isHintUsed()) : null;
        AnswerCheckResponse result = question.check(answer.answer(), confidence);
        if (!result.correct()) {
            mistakeService.recordLocked(locked, MistakeSource.PRACTICE, itemRef, set.getTitle(),
                    question, answer.answer(), confidence == AnswerConfidence.SURE);
        }
        logged.setCorrect(result.correct());
        logged.setConfidence(confidence);
        answerRepository.save(logged);
        return result;
    }

    /** A board is one submission. Either all of its answers and mistakes are recorded or none of them are. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public MatchingCheckDto.Response checkPairs(SecurityUserDetails currentUser, Long id, MatchingCheckDto.Request request,
            UUID operationId, String expectedRevision) {
        StudentProfile student = accessService.requireStudentForSubmission(currentUser, operationId);
        return receipts.run(operationId, currentUser.getUserId(), List.of("practice.checkPairs", id, request),
                MatchingCheckDto.Response.class,
                () -> checkPairs(student, published(PracticeType.MATCHING, id, expectedRevision, true), request));
    }

    private MatchingCheckDto.Response checkPairs(StudentProfile student, PracticeActivityContent set,
            MatchingCheckDto.Request request) {
        List<Item> items = catalog.content(set).items();
        Map<String, String> pairs = LearnAnswers.firstAnswers(request.answers(),
                PracticeItemAnswerRequest::itemKey, PracticeItemAnswerRequest::answer);
        Set<String> meanings = items.stream().map(item -> LearnAnswers.normalize(item.data().meaning()))
                .collect(Collectors.toSet());
        Set<String> submitted = pairs.values().stream().map(LearnAnswers::normalize).collect(Collectors.toSet());
        if (request.answers().size() != items.size() || !submitted.equals(meanings)
                || items.stream().anyMatch(item -> !pairs.containsKey(item.key()))) {
            throw new ResponseStatusException(BAD_REQUEST, "Pair each word with one meaning.");
        }

        StudentProfile locked = accessService.lockProfile(student);
        List<String> refs = items.stream().map(item -> mistakeRef(PracticeType.MATCHING, set, item)).toList();
        Map<String, LocalDateTime> latest = latestEvents(locked, refs);
        Map<String, Boolean> correct = new LinkedHashMap<>();
        Map<String, PracticeMistake> mistakes = new LinkedHashMap<>();
        List<PracticeAnswer> answers = new ArrayList<>(items.size());
        for (int i = 0; i < items.size(); i++) {
            Item item = items.get(i);
            String ref = refs.get(i);
            String given = pairs.get(item.key());
            boolean matched = LearnAnswers.matches(item.data().meaning(), given);
            correct.put(item.key(), matched);
            if (!matched) {
                mistakes.put(ref, new PracticeMistake(item.gradable(), given));
            }
            PracticeAnswer logged = newAnswer(locked, PracticeType.MATCHING, ref, latest);
            logged.setCorrect(matched);
            answers.add(logged);
        }
        mistakeService.recordPracticeBatchLocked(locked, set.getTitle(), mistakes);
        answerRepository.saveAll(answers);
        return new MatchingCheckDto.Response(correct);
    }

    private Map<String, LocalDateTime> latestEvents(StudentProfile locked, List<String> refs) {
        List<String> hints = refs.stream().map(ref -> HINT_REF + ref).toList();
        return answerRepository.latestEvents(locked.getId(), refs, hints).stream()
                .collect(Collectors.toMap(ItemTime::getItemRef, ItemTime::getLatest));
    }

    /** Keep timestamps monotonic with HintPolicyService so no later answer consumes the same hint twice. */
    private PracticeAnswer newAnswer(StudentProfile locked, PracticeType type, String itemRef,
            Map<String, LocalDateTime> latest) {
        LocalDateTime previous = latest.getOrDefault(itemRef, LocalDateTime.MIN);
        LocalDateTime hint = latest.getOrDefault(HINT_REF + itemRef, LocalDateTime.MIN);
        boolean hintUsed = hint.isAfter(previous);
        LocalDateTime lastEvent = hintUsed ? hint : previous;
        LocalDateTime now = clock.serverNow();
        LocalDateTime checkedAt = now.isBefore(lastEvent) ? lastEvent : now;
        PracticeAnswer logged = new PracticeAnswer();
        logged.setStudent(locked);
        logged.setPracticeType(type);
        logged.setItemRef(itemRef);
        logged.setHintUsed(hintUsed);
        logged.setCreatedAt(checkedAt);
        logged.setUpdatedAt(checkedAt);
        return logged;
    }

    /**
     * The one hint for an item, as much as the student's level gives. Hints are refused when the student turned them
     * off, and for one more item once the run has used its level's hints per set; a flashcard set has none. Every hint
     * given is recorded ({@link HintPolicyService#hintInRun}), so the limit and the guess rule of {@link #check} count
     * what the server served. A Matching board is one question with one hint: the pair of one word
     * ({@link HintPolicyService#pairInRun}).
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public HintDto.Step hint(
            SecurityUserDetails currentUser, PracticeType type, Long id, HintDto.Request request, String expectedRevision) {
        StudentProfile student = accessService.requireStudent(currentUser);
        PracticeActivityContent set = published(type, id, expectedRevision, true);
        if (type == PracticeType.FLASHCARDS) {
            hintPolicyService.requireHintsOn(student);
            throw new ResponseStatusException(BAD_REQUEST, "There is no further hint for this item.");
        }
        SetContent content = catalog.content(set);
        Item item = item(content, request.itemKey());
        HintPolicyService.Run run = new HintPolicyService.Run(request.runStartedAt(), request.runSignature());
        List<HintDto.Step> ladder = switch (type) {
            case FLASHCARDS -> List.of();
            case TRACING -> HintBuilder.tracingLadder(item.data().hanzi(), content.strokeCount());
            case MATCHING -> HintBuilder.pairLadder(item.gradable());
            case TYPING -> HintBuilder.typingLadder(item.gradable());
            case LISTENING, DRAG_DROP -> HintBuilder.ladder(item.gradable());
        };
        String scope = hintScope(type, set);
        String itemRef = scope + item.key();
        if (type == PracticeType.MATCHING) {
            return hintPolicyService.pairInRun(student, scope, itemRef, run, ladder);
        }
        // Scope duplicate-row suppression to after the item's last checked answer (read after locking inside serveInRun)
        // so retries ("Once more, to make sure") record a fresh post-answer hint for hintUsed and GUESS enforcement.
        // Tracing has no /check endpoint and never writes PracticeAnswer rows, so skip the lookup for it.
        String ref = mistakeRef(type, set, item);
        return hintPolicyService.hintInRun(student, scope, itemRef, run, ladder,
                type == PracticeType.TRACING ? null : studentId -> answerRepository.findLastAnsweredAt(studentId, ref));
    }

    /**
     * Typing: the words the typed pinyin spells. Like a keyboard, it offers words only once the pinyin of a word is
     * complete; the answer is one of them, never marked.
     */
    @Transactional(readOnly = true)
    public TypingCandidatesDto.Response candidates(
            SecurityUserDetails currentUser, Long id, TypingCandidatesDto.Request request, String expectedRevision) {
        accessService.requireStudent(currentUser);
        PracticeActivityContent set = published(PracticeType.TYPING, id, expectedRevision, false);
        Item item = item(catalog.content(set), request.itemKey());
        String typed = Pinyin.typed(request.pinyin());
        if (typed.isEmpty() || !typed.equals(Pinyin.typed(item.data().pinyin()))) {
            return new TypingCandidatesDto.Response(List.of());
        }
        return new TypingCandidatesDto.Response(item.gradable().options().stream().map(ChoiceOptionDto::text).toList());
    }

    /**
     * Grades a finished run and records it; XP only the first time every item is right. A flashcard set is a review:
     * each card's answer is the learner's rating, "Got it" counts as right, a card still being learned becomes a
     * mistake (asked in the Mistakes review as what the word means), and the first finished review pays the set's XP
     * whatever the ratings.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public PracticeCompleteResponse complete(
            SecurityUserDetails currentUser, PracticeType type, Long id, PracticeCompleteRequest request,
            UUID operationId, String expectedRevision) {
        StudentProfile student = accessService.requireStudentForSubmission(currentUser, operationId);
        return receipts.run(operationId, currentUser.getUserId(), List.of("practice.complete", type, id, request),
                PracticeCompleteResponse.class, () -> complete(student, type, published(type, id, expectedRevision, true), request));
    }

    private PracticeCompleteResponse complete(StudentProfile student, PracticeType type, PracticeActivityContent set,
            PracticeCompleteRequest request) {
        SetContent content = catalog.content(set);
        Map<String, String> answers =
                LearnAnswers.firstAnswers(request.answers(), PracticeItemAnswerRequest::itemKey, PracticeItemAnswerRequest::answer);
        int itemCount = content.items().size();
        int correctCount = grade(type, content, answers, request.strokeCount());
        boolean allCorrect = correctCount == itemCount;

        XpService.XpSession session = xpService.begin(student);
        String setTitle = TextUtils.defaultIfBlank(set.getTitle(), "Practice set");
        boolean finishedSet = allCorrect || type == PracticeType.FLASHCARDS;
        if (finishedSet) {
            session.award(type.referenceType(), set.getId(), set.getXpReward(), setTitle);
            session.finishedLessonOrSet();
        }
        if (type == PracticeType.FLASHCARDS && !allCorrect) {
            Map<String, PracticeMistake> cards = new LinkedHashMap<>();
            for (Item card : content.items()) {
                if (STILL_LEARNING.equals(answers.get(card.key()))) {
                    cards.put(mistakeRef(type, set, card),
                            new PracticeMistake(PracticeCatalog.flashcardQuestion(content, card), null));
                }
            }
            mistakeService.recordPracticeBatchLocked(session.student(), setTitle, cards);
        }
        PracticeCompletion completion = new PracticeCompletion();
        completion.setStudent(session.student());
        completion.setPracticeType(type);
        completion.setActivityId(set.getId());
        completion.setCorrectCount(correctCount);
        completion.setItemCount(itemCount);
        completion.setCreatedAt(session.sessionTimestamp());
        completion.setUpdatedAt(session.sessionTimestamp());
        completionRepository.saveAndFlush(completion);

        PracticeCompleteResponse.NextSet nextSet = directory.nextSet(type, student.getId(), set).orElse(null);
        return new PracticeCompleteResponse(type, correctCount, itemCount, allCorrect, nextSet, session.finish());
    }

    private static int grade(PracticeType type, SetContent content, Map<String, String> answers, Integer strokeCount) {
        if (type == PracticeType.TRACING) {
            if (strokeCount == null) {
                throw new ResponseStatusException(BAD_REQUEST, "Draw the character before you finish.");
            }
            return strokeCount >= content.strokeCount() ? content.items().size() : 0;
        }
        int correct = 0;
        for (Item item : content.items()) {
            String answer = answers.get(item.key());
            if (type == PracticeType.FLASHCARDS) {
                if (GOT_IT.equals(answer)) {
                    correct++;
                } else if (!STILL_LEARNING.equals(answer)) {
                    throw new ResponseStatusException(BAD_REQUEST, "Rate each card Got it or Still learning.");
                }
            } else if (!answers.containsKey(item.key())) {
                // A present null is a skip. An absent answer means the run is incomplete.
                throw new ResponseStatusException(BAD_REQUEST, "Answer or skip every item before you finish the set.");
            } else if (item.gradable().isCorrect(answer)) {
                correct++;
            }
        }
        return correct;
    }

    private static AnswerConfidence confidenceAfter(PracticeItemAnswerRequest answer, boolean hintUsed) {
        if (answer.answer() == null) {
            return null;
        }
        return hintUsed ? AnswerConfidence.GUESS : answer.confidence();
    }

    private static boolean isUncountedSkip(PracticeType type, PracticeItemAnswerRequest answer) {
        return answer.audioFailed() && type == PracticeType.LISTENING && answer.answer() == null;
    }

    private static Item item(SetContent content, String itemKey) {
        return content.items().stream()
                .filter(candidate -> candidate.key().equals(itemKey))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "This item is not part of the set."));
    }

    // Every edit, including child-only changes, stamps the parent in PracticeCatalog.save.
    private static String revision(PracticeActivityContent set) {
        return set.getUpdatedAt().toString();
    }

    private PracticeActivityContent published(PracticeType type, Long id, String expectedRevision, boolean lockForGrading) {
        PracticeActivityContent published = directory.find(type, id, lockForGrading)
                .filter(set -> set.getContentStatus() == ContentStatus.PUBLISHED)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "This practice set is not available."));
        if (expectedRevision != null && !revision(published).equals(expectedRevision)) {
            throw new ResponseStatusException(CONFLICT, "This practice set changed. Open the latest version to try again.");
        }
        return published;
    }

    /** The key of a Practice item's waiting mistake (one row per item and student). */
    public static String mistakeRef(PracticeType type, PracticeActivityContent set, Item item) {
        return type.name() + "#" + set.getId() + "#" + item.key();
    }

    /** What a run of a set is signed for, and its items' served hints start with ({@code PRACTICE#LISTENING#3#}). */
    private static String hintScope(PracticeType type, PracticeActivityContent set) {
        return HINT_REF + type.name() + "#" + set.getId() + "#";
    }

    /** What a student may see of an item before answering it. */
    private static PracticeSetResponse.Item view(PracticeType type, Item item) {
        PracticeItemDto data = item.data();
        return switch (type) {
            case FLASHCARDS, TRACING -> new PracticeSetResponse.Item(item.key(), null, data.hanzi(), data.pinyin(),
                    data.meaning(), null, data.example(), data.exampleMeaning(), List.of(), List.of());
            case LISTENING -> new PracticeSetResponse.Item(item.key(), data.prompt(), null, null, null,
                    data.audioText(), null, null, data.options(), List.of());
            case DRAG_DROP -> new PracticeSetResponse.Item(item.key(), null, null, null, data.meaning(), null, null,
                    null, List.of(), item.gradable().tiles());
            case MATCHING -> new PracticeSetResponse.Item(item.key(), null, data.hanzi(), data.pinyin(), null, null,
                    null, null, List.of(), List.of());
            // Only the meaning: the pinyin is what the student types, the characters what they choose.
            case TYPING -> new PracticeSetResponse.Item(item.key(), null, null, null, data.meaning(), null, null, null,
                    List.of(), List.of());
        };
    }
}
