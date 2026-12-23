package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.entity.ClassActivityCompletion;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.MatchingGameItem;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.enums.ClassActivityType;
import com.example.aichinese.entity.enums.EnumLookups;
import com.example.aichinese.repository.ClassActivityCompletionRepository;
import com.example.aichinese.repository.ClassActivityCompletionRepository.ActivityRow;
import com.example.aichinese.repository.LessonRepository.StudentLesson;
import com.example.aichinese.repository.QuizRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.learn.HintPolicyService;
import com.example.aichinese.util.TextUtils;

import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;

/**
 * The practice activities of a class lesson in focus mode: flashcards (the activity's cards, reviewed card by card),
 * character tracing (not graded) and matching (checked on the server, so the answer key never reaches the browser
 * before an answer). Finishing an activity completes a lesson step; classes give no XP.
 */
@Service
@RequiredArgsConstructor
public class StudentClassActivityService {

    private static final String ACTIVITY_NOT_FOUND = "Activity was not found.";

    private final ClassAccessService access;
    private final StudentLearningAccessService studentAccess;
    private final ClassContentSupport content;
    private final ClassProgressService progress;
    private final ClassActivityCompletionRepository completionRepository;
    private final QuizRepository quizRepository;
    private final HintPolicyService hintPolicyService;
    private final OperationReceipts receipts;
    private final EntityManager entityManager;

    private record OpenActivity(StudentProfile student, Long classId, Lesson lesson, ClassActivityType type, LessonActivity activity) {
    }

    private static ClassActivityType activityType(String type) {
        return EnumLookups.tryFrom(ClassActivityType.class, type)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, ACTIVITY_NOT_FOUND));
    }

    private OpenActivity open(StudentProfile student, ClassActivityType type, Long activityId, boolean forWrite) {
        LessonActivity activity = content.findActivity(type, activityId)
                .filter(found -> found.getLesson() != null)
                .filter(ClassContentSupport::isLive)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, ACTIVITY_NOT_FOUND));
        Long lessonId = activity.lessonId();
        StudentLesson context = forWrite ? access.lockOpenLesson(student, lessonId) : access.requireOpenLesson(student, lessonId);
        // The activity was read to locate the lock. A publication may have changed the tracing fields while we waited.
        if (forWrite && type == ClassActivityType.TRACING) {
            entityManager.refresh(activity);
        }
        return new OpenActivity(student, context.coursePackage().getId(), context.lesson(), type, activity);
    }

    @Transactional(readOnly = true)
    public LessonResponses.ActivityPlay play(SecurityUserDetails currentUser, String type, Long activityId) {
        OpenActivity open = open(studentAccess.requireStudent(currentUser), activityType(type), activityId, false);
        List<ActivityRow> rows = completionRepository
                .findLiveActivities(open.student().getId(), List.of(open.lesson().getId()));
        List<LessonResponses.ActivityRef> activities = rows.stream()
                .map(row -> new LessonResponses.ActivityRef(row.type(), row.id())).toList();
        int index = activities.indexOf(new LessonResponses.ActivityRef(open.type().name(), activityId));
        if (index < 0) {
            throw new ResponseStatusException(NOT_FOUND, ACTIVITY_NOT_FOUND);
        }
        List<LessonResponses.KeyPhrase> cards = List.of();
        List<LessonResponses.TraceCharacter> characters = List.of();
        List<LessonResponses.MatchWord> words = List.of();
        List<String> meanings = List.of();
        List<MatchingGameItem> items = List.of();
        switch (open.type()) {
            case FLASHCARDS -> cards = flashcards(open);
            case TRACING -> characters = TracingCharacters.read((TracingExercise) open.activity());
            case MATCHING -> {
                items = content.matchingItems(activityId);
                words = new ArrayList<>(items.size());
                meanings = new ArrayList<>(items.size());
                for (MatchingGameItem item : items) {
                    words.add(new LessonResponses.MatchWord(item.getId(), item.getLeftText(), item.getPinyin()));
                    meanings.add(item.getRightText());
                }
                Collections.shuffle(meanings);
            }
        }
        return new LessonResponses.ActivityPlay(
                open.type().name(),
                activityId,
                revision(open, cards, characters, items),
                open.classId(),
                open.lesson().getId(),
                open.activity().getTitle(),
                quizRepository.hintsAllowed(open.lesson().getId()),
                index + 1,
                activities.size(),
                open.lesson().getTitle(),
                next(open, rows, index).map(activities::get).orElse(null),
                cards,
                characters,
                words,
                meanings);
    }

    /**
     * The index of the activity to go on to: the next one still to do, whatever the order the student took them in.
     * None when only the quiz is left. A completed lesson is gone through again in its own order.
     */
    private Optional<Integer> next(OpenActivity open, List<ActivityRow> rows, int index) {
        for (int offset = 1; offset < rows.size(); offset++) {
            int candidate = (index + offset) % rows.size();
            if (rows.get(candidate).completionId() == null) {
                return Optional.of(candidate);
            }
        }
        return index + 1 < rows.size() && progress.lessonState(open.student(), open.lesson()).completed()
                ? Optional.of(index + 1) : Optional.empty();
    }

    /** A Flashcards activity without cards of its own shows the lesson's key phrases. */
    private List<LessonResponses.KeyPhrase> flashcards(OpenActivity open) {
        List<LessonResponses.KeyPhrase> own = content.cardViews(open.activity().getId());
        return own.isEmpty() ? content.keyPhraseViews(open.lesson().getId()) : own;
    }

    /** Only published exercise content matters. Drafts, unrelated edits and shuffling the board do not invalidate a run. */
    private String revision(OpenActivity open, List<LessonResponses.KeyPhrase> cards,
            List<LessonResponses.TraceCharacter> characters, List<MatchingGameItem> items) {
        return receipts.fingerprint(List.of(open.type(), open.activity().getId(), cards, characters,
                items.stream().map(item -> new LessonResponses.MatchWord(item.getId(), item.getLeftText(), item.getPinyin())).toList(),
                items.stream().map(MatchingGameItem::getRightText).sorted().toList()));
    }

    private void requireRevision(OpenActivity open, String expected, List<MatchingGameItem> items) {
        if (expected == null) {
            return;
        }
        String current = revision(open,
                open.type() == ClassActivityType.FLASHCARDS ? flashcards(open) : List.of(),
                open.type() == ClassActivityType.TRACING ? TracingCharacters.read((TracingExercise) open.activity()) : List.of(),
                items);
        if (!current.equals(expected)) {
            throw new ResponseStatusException(CONFLICT, "This activity changed. Reload it to start again.");
        }
    }

    /** Flashcards (every card reviewed) and tracing (not graded) complete when the student says so. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LessonResponses.ActivityOutcome complete(SecurityUserDetails currentUser, String type, Long activityId,
            String expectedRevision, UUID operationId) {
        OpenActivity open = open(studentAccess.requireLockedStudent(currentUser), activityType(type), activityId, true);
        if (open.type() == ClassActivityType.MATCHING) {
            throw new ResponseStatusException(BAD_REQUEST, "Check your pairs to finish a matching activity.");
        }
        return receipts.run(operationId, open.student().getUser().getId(),
                new Submission(open.type(), activityId, expectedRevision, null), LessonResponses.ActivityOutcome.class, () -> {
                    requireRevision(open, expectedRevision, List.of());
                    return recordOutcome(open, List.of());
                });
    }

    private record Submission(ClassActivityType classActivity, Long id, String revision, ClassRequests.MatchingAnswer answer) {
    }

    /** Checks the student's pairs; the activity completes when every pair is right. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LessonResponses.ActivityOutcome checkMatching(
            SecurityUserDetails currentUser,
            Long activityId,
            ClassRequests.MatchingAnswer request, String expectedRevision, UUID operationId) {
        OpenActivity open = open(studentAccess.requireLockedStudent(currentUser), ClassActivityType.MATCHING, activityId, true);
        return receipts.run(operationId, open.student().getUser().getId(),
                new Submission(open.type(), activityId, expectedRevision, request), LessonResponses.ActivityOutcome.class,
                () -> grade(open, request, expectedRevision));
    }

    private LessonResponses.ActivityOutcome grade(OpenActivity open, ClassRequests.MatchingAnswer request, String revision) {
        List<MatchingGameItem> items = content.matchingItems(open.activity().getId());
        requireRevision(open, revision, items);
        Map<Long, String> chosen = new HashMap<>();
        for (ClassRequests.ChosenPair pair : request.pairs()) {
            if (chosen.containsKey(pair.wordId())) {
                throw new ResponseStatusException(BAD_REQUEST, "Choose one meaning per word.");
            }
            chosen.put(pair.wordId(), pair.meaning());
        }
        List<LessonResponses.PairResult> results = new ArrayList<>();
        boolean allRight = true;
        for (MatchingGameItem item : items) {
            String meaning = chosen.remove(item.getId());
            boolean correct = meaning != null
                    && TextUtils.normalizeAnswerText(meaning).equals(TextUtils.normalizeAnswerText(item.getRightText()));
            allRight &= correct;
            results.add(new LessonResponses.PairResult(item.getId(), correct));
        }
        if (!chosen.isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "Pair the words of this activity only.");
        }
        if (!allRight) {
            return new LessonResponses.ActivityOutcome(false, results, false);
        }
        return recordOutcome(open, results);
    }

    /**
     * The meaning of one word, for the matching hint: only in a lesson whose "Allow SparkBot hints" is on (the
     * setting of its quiz).
     */
    @Transactional(readOnly = true)
    public LessonResponses.MatchHint matchingHint(SecurityUserDetails currentUser, Long activityId, Long wordId,
            String expectedRevision) {
        OpenActivity open = open(studentAccess.requireStudent(currentUser), ClassActivityType.MATCHING, activityId, false);
        if (!quizRepository.hintsAllowed(open.lesson().getId())) {
            throw new ResponseStatusException(BAD_REQUEST, "Hints are not available in this activity.");
        }
        hintPolicyService.requireHintsOn(open.student());
        List<MatchingGameItem> items = content.matchingItems(activityId);
        requireRevision(open, expectedRevision, items);
        return items.stream()
                .filter(item -> item.getId().equals(wordId))
                .findFirst()
                .map(item -> new LessonResponses.MatchHint(item.getId(), item.getRightText()))
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Pair the words of this activity only."));
    }

    /** Saves the completion and the progress it earns while the caller holds the learner's lock. */
    private LessonResponses.ActivityOutcome recordOutcome(OpenActivity open, List<LessonResponses.PairResult> results) {
        ClassActivityType type = open.type();
        LocalDateTime now = LocalDateTime.now();
        ClassActivityCompletion completion = completionRepository
                .findByStudentIdAndActivityTypeAndActivityId(open.student().getId(), type, open.activity().getId())
                .orElse(null);
        boolean firstCompletion = completion == null;
        if (firstCompletion) {
            completion = new ClassActivityCompletion();
            completion.setStudent(open.student());
            completion.setLesson(open.lesson());
            completion.setActivityType(type);
            completion.setActivityId(open.activity().getId());
        } else {
            completion.setTimesCompleted(completion.getTimesCompleted() + 1);
        }
        completion.setCompletedAt(now);
        completionRepository.save(completion);
        ClassProgressService.LessonState after = progress.recordProgress(open.student(), open.lesson());
        return new LessonResponses.ActivityOutcome(true, results, firstCompletion && after.completed());
    }
}
