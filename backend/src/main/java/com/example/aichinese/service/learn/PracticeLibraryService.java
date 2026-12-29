package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.learn.AdminPracticeSetDetailResponse;
import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.dto.learn.PracticeSetRequest;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.AuditLogRepository;
import com.example.aichinese.repository.AuditLogRepository.Action;
import com.example.aichinese.repository.LearningMistakeRepository;
import com.example.aichinese.repository.PracticeCompletionRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.learn.PracticeCatalog.Item;
import com.example.aichinese.service.learn.PracticeCatalog.SetContent;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import lombok.RequiredArgsConstructor;

/**
 * The admin Practice library: every practice set of the six types (made by the MandarinSpark team; the activities of
 * class lessons are not practice sets). New sets start as drafts; publish, unpublish, archive and restore go live at
 * once and are audited, and a set's first publication tells the active learners ("New in Practice"). Archiving hides
 * a set from students and keeps their XP and progress, and puts away a draft nobody needs; a restored set is a draft
 * again, while the Undo of an archive puts it back as it was. History records creation, status changes and edits to
 * published sets. Draft edits are not audited.
 */
@Service
@RequiredArgsConstructor
@Transactional(isolation = Isolation.READ_COMMITTED)
public class PracticeLibraryService {

    private static final String CREATE_ACTION = "PRACTICE_SET_CREATE";
    private static final String UPDATE_ACTION = "PRACTICE_SET_UPDATE";
    private static final String PUBLISH_ACTION = "PRACTICE_SET_PUBLISH";
    private static final String UNPUBLISH_ACTION = "PRACTICE_SET_UNPUBLISH";
    private static final String ARCHIVE_ACTION = "PRACTICE_SET_ARCHIVE";
    private static final String RESTORE_ACTION = "PRACTICE_SET_RESTORE";
    /** A set taken back within this time was published by mistake. */
    private static final Duration SLIP = Duration.ofHours(1);
    private static final Set<String> STATUS_ACTIONS =
            Set.of(CREATE_ACTION, PUBLISH_ACTION, UNPUBLISH_ACTION, ARCHIVE_ACTION, RESTORE_ACTION);

    private static final Map<String, String> HISTORY_ACTIONS = Map.of(
            CREATE_ACTION, "CREATED",
            UPDATE_ACTION, "UPDATED",
            PUBLISH_ACTION, "PUBLISHED",
            UNPUBLISH_ACTION, "UNPUBLISHED",
            ARCHIVE_ACTION, "ARCHIVED",
            RESTORE_ACTION, "RESTORED");

    private final PracticeCatalog catalog;
    private final PracticeSetDirectory directory;
    private final PracticeCompletionRepository completionRepository;
    private final AuditLogService auditLogService;
    private final OperationReceipts receipts;
    private final AuditLogRepository auditLogRepository;
    private final CurrentAccount currentAccount;
    private final LearnerNotifications learnerNotifications;
    private final LearningMistakeRepository mistakeRepository;
    private final LearnClock clock;
    private final EntityManager entityManager;

    @Transactional(readOnly = true)
    public AdminPracticeSetDetailResponse detail(PracticeType type, Long id) {
        return toDetail(type, directory.require(type, id));
    }

    public AdminPracticeSetDetailResponse create(SecurityUserDetails admin, PracticeType type, PracticeSetRequest request,
            UUID operationId) {
        User author = currentAccount.lockForRead(admin);
        return receipts.runWithReference(operationId, author.getId(), List.of("practiceSet.create", type, request),
                Long.class, () -> createDraft(admin, author, type, request), AdminPracticeSetDetailResponse::id, id -> detail(type, id));
    }

    private AdminPracticeSetDetailResponse createDraft(SecurityUserDetails admin, User author, PracticeType type,
            PracticeSetRequest request) {
        PracticeActivityContent set = catalog.create(type, request, author);
        audit(admin, CREATE_ACTION, type, set, "Admin created a " + type.setLabel() + " as a draft.");
        return toDetail(type, set);
    }

    /** Edits go live at once, also on a published set, whose edit is audited; an archived set is read-only. */
    public AdminPracticeSetDetailResponse update(SecurityUserDetails admin, PracticeType type, Long id, PracticeSetRequest request,
            String expectedRevision) {
        PracticeActivityContent set = lockSet(admin, type, id, null);
        if (set.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(CONFLICT, "Restore this set before you edit it.");
        }
        SetContent content = catalog.content(set);
        PracticeSetRequest current = content.editableRequest(set);
        PracticeSetRequest edited = PracticeCatalog.editableFields(type, request);
        if (current.equals(edited)) {
            return toDetail(type, set, content);
        }
        if (!revision(type, set, current).equals(expectedRevision)) {
            throw new ResponseStatusException(CONFLICT, "This activity changed while you were editing it.");
        }
        if (current.sameExercises(edited)) {
            catalog.updateMetadata(type, set, edited);
            entityManager.flush();
        } else {
            // Snapshot questions before overwriting their rows, then use the saved item keys for Revision.
            Map<String, GradableItem> before = questions(content);
            catalog.update(set, edited);
            entityManager.flush();
            content = catalog.content(set);
            correctWaitingMistakes(type, set, before, questions(content));
        }
        if (set.getContentStatus() == ContentStatus.PUBLISHED) {
            audit(admin, UPDATE_ACTION, type, set, "Admin edited a published " + type.setLabel() + ".");
        }
        return toDetail(type, set, content);
    }

    /** The items as Revision asks them, by key; characters to trace are not asked there. */
    private static Map<String, GradableItem> questions(SetContent content) {
        Map<String, GradableItem> questions = new LinkedHashMap<>();
        for (Item item : content.items()) {
            GradableItem question = item.gradable();
            if (question != null) {
                questions.put(item.key(), question);
            }
        }
        return questions;
    }

    /**
     * Brings an edit to the learners who have an item of the set on their Revision list. An item that is still the same
     * exercise is asked as it is now: a tone mark, a wrong answer that was right as well or the explanation was put right.
     * One whose question or answer was put right could only be cleared by repeating what was wrong, so it leaves the list
     * (without XP). An item that was taken out or replaced altogether stays as the learner missed it.
     */
    private void correctWaitingMistakes(
            PracticeType type, PracticeActivityContent set, Map<String, GradableItem> before, Map<String, GradableItem> after) {
        var wasCorrected = correctionTest(type, before, after);
        List<String> corrected = new ArrayList<>();
        before.forEach((key, old) -> {
            String itemRef = PracticeService.mistakeRef(type, set, key);
            GradableItem now = after.get(key);
            if (now == null) {
                if (wasCorrected.test(old)) {
                    corrected.add(itemRef);
                }
            } else if (!now.equals(old)) {
                mistakeRepository.refreshWaiting(itemRef, now.prompt(), now.hanzi(), now.pinyin(), now.meaning(), now.audioText(),
                        now.choicesJson(), now.answer(), now.explanation(), clock.serverNow());
            }
        });
        if (!corrected.isEmpty()) {
            var clearedAt = clock.serverNow();
            if (mistakeRepository.clearWaiting(corrected, clearedAt) > 0) {
                learnerNotifications.practiceItemsCorrected(corrected, clearedAt);
            }
        }
    }

    /**
     * Another answer to the same question, or another question with the same answer (a misspelt word on a card). In a
     * listening question the word can be in the audio, the wording and the answers at once.
     */
    private static Predicate<GradableItem> correctionTest(
            PracticeType type, Map<String, GradableItem> before, Map<String, GradableItem> after) {
        List<GradableItem> added = after.keySet().stream().filter(key -> !before.containsKey(key)).map(after::get).toList();
        return switch (type) {
            case LISTENING -> {
                var all = Stream.concat(before.values().stream(), after.values().stream()).toList();
                var prompts = uniqueMatches(all, added, item -> LearnAnswers.normalize(item.prompt()));
                var distractors = uniqueMatches(all, added, PracticeLibraryService::wrongAnswers);
                yield old -> {
                    String prompt = LearnAnswers.normalize(old.prompt());
                    return (!prompt.isEmpty() && prompts.contains(prompt)) || distractors.contains(wrongAnswers(old))
                            || added.stream().anyMatch(item -> item.isCorrect(old.answer())
                                    || LearnAnswers.matches(item.audioText(), old.audioText()));
                };
            }
            case DRAG_DROP, TYPING -> old -> added.stream().anyMatch(item ->
                    LearnAnswers.matches(item.meaning(), old.meaning()) != item.isCorrect(old.answer()));
            case FLASHCARDS, MATCHING, TRACING -> old -> added.stream().anyMatch(item ->
                    LearnAnswers.matches(item.hanzi(), old.hanzi()) != item.isCorrect(old.answer()));
        };
    }

    /**
     * An entire set can ask "Which number?" or offer the same wrong options. If an old item matches an added one,
     * two occurrences in both snapshots combined means exactly one before and one after, including unchanged items.
     */
    private static <T> Set<T> uniqueMatches(List<GradableItem> all, List<GradableItem> added, Function<GradableItem, T> part) {
        var counts = all.stream().collect(Collectors.groupingBy(part, Collectors.counting()));
        return added.stream().map(part).filter(value -> counts.get(value) == 2).collect(Collectors.toSet());
    }

    private static Set<String> wrongAnswers(GradableItem question) {
        return question.options().stream().map(ChoiceOptionDto::text).filter(text -> !question.isCorrect(text))
                .map(LearnAnswers::normalize).collect(Collectors.toSet());
    }

    public AdminPracticeSetDetailResponse publish(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = lockSet(admin, type, id, expectedUpdatedAt);
        if (set.getContentStatus() == ContentStatus.PUBLISHED) {
            throw new ResponseStatusException(BAD_REQUEST, "This set is already published.");
        }
        if (set.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "Restore this set instead of publishing it.");
        }
        return changeStatus(admin, type, set, ContentStatus.PUBLISHED, PUBLISH_ACTION, "published");
    }

    /**
     * Back to draft hides the set and withdraws unread announcements together. Publication history only decides
     * whether publishing it again counts as new. A read announcement stays in the learner's history.
     */
    public AdminPracticeSetDetailResponse unpublish(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = lockSet(admin, type, id, expectedUpdatedAt);
        if (set.getContentStatus() != ContentStatus.PUBLISHED) {
            throw new ResponseStatusException(BAD_REQUEST, "Only a published set can be unpublished.");
        }
        AdminPracticeSetDetailResponse draft =
                changeStatus(admin, type, set, ContentStatus.DRAFT, UNPUBLISH_ACTION, "unpublished");
        learnerNotifications.practiceSetWithdrawn(type, id);
        return draft;
    }

    /**
     * Whether learners could play the set before. Delivery records can disappear with a learner's account, so the audit
     * log says: a set made here was live once it was published, unless it was unpublished or archived within the hour; a
     * seeded one, without a creation entry, when anything has happened to it.
     */
    private boolean hasBeenLive(PracticeType type, Long id) {
        List<Action> changes = statusChanges(type, id, Pageable.unpaged());
        // Newest first, so each publication follows the entry that ended it.
        LocalDateTime withdrawnAt = null;
        for (Action change : changes) {
            if (CREATE_ACTION.equals(change.type())) {
                return false;
            }
            if (UNPUBLISH_ACTION.equals(change.type()) || ARCHIVE_ACTION.equals(change.type())) {
                withdrawnAt = change.at();
            } else if (PUBLISH_ACTION.equals(change.type())
                    && (withdrawnAt == null || !withdrawnAt.isBefore(change.at().plus(SLIP)))) {
                return true;
            }
        }
        // No creation entry: seeded sets started out published.
        return !changes.isEmpty();
    }

    /** Archives a published set, or a draft the team no longer needs (it never has to go live for that). */
    public AdminPracticeSetDetailResponse archive(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = lockSet(admin, type, id, expectedUpdatedAt);
        if (set.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "This set is already archived.");
        }
        AdminPracticeSetDetailResponse archived =
                changeStatus(admin, type, set, ContentStatus.ARCHIVED, ARCHIVE_ACTION, "archived");
        learnerNotifications.practiceSetWithdrawn(type, id);
        return archived;
    }

    private List<Action> statusChanges(PracticeType type, Long id, Pageable page) {
        return auditLogRepository.findRecentActions(type.referenceType(), id, STATUS_ACTIONS, page);
    }

    /** A restored set comes back as a draft: an admin checks it and publishes it again. */
    public AdminPracticeSetDetailResponse restore(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = requireArchived(admin, type, id, expectedUpdatedAt);
        return changeStatus(admin, type, set, ContentStatus.DRAFT, RESTORE_ACTION, "restored");
    }

    /**
     * The Undo of Archive: the set goes back to what it was before (published, or a draft), unlike Restore, which
     * always makes a draft. Published again, it is audited as published; learners are not told of it again, unless it
     * was archived within the hour of its first publication, which took that and its announcement back.
     */
    public AdminPracticeSetDetailResponse unarchive(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = requireArchived(admin, type, id, expectedUpdatedAt);
        // An archived set's latest status change is always its archiving; the one before says what it was. Without one
        // a set made here was still a draft, and a seeded one was published.
        List<Action> recent = statusChanges(type, id, Pageable.ofSize(2));
        if (recent.size() > 1 && !PUBLISH_ACTION.equals(recent.get(1).type())) {
            return changeStatus(admin, type, set, ContentStatus.DRAFT, RESTORE_ACTION, "undid the archiving of");
        }
        return changeStatus(admin, type, set, ContentStatus.PUBLISHED, PUBLISH_ACTION, "undid the archiving of");
    }

    private PracticeActivityContent requireArchived(SecurityUserDetails admin, PracticeType type, Long id, Instant expectedUpdatedAt) {
        PracticeActivityContent set = lockSet(admin, type, id, expectedUpdatedAt);
        if (set.getContentStatus() != ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "Only an archived set can be restored.");
        }
        return set;
    }

    /** Check the actor and platform ownership, then reload the latest state under the set's write lock. */
    private PracticeActivityContent lockSet(SecurityUserDetails admin, PracticeType type, Long id, Instant expectedUpdatedAt) {
        currentAccount.lockForRead(admin);
        PracticeActivityContent set = directory.require(type, id);
        entityManager.refresh(set, LockModeType.PESSIMISTIC_WRITE);
        if (!set.isUnchangedSince(expectedUpdatedAt)) {
            throw new ResponseStatusException(CONFLICT, "This activity has changed. Review it before trying again.");
        }
        return set;
    }

    private AdminPracticeSetDetailResponse changeStatus(
            SecurityUserDetails admin,
            PracticeType type,
            PracticeActivityContent set,
            ContentStatus target,
            String action,
            String verb) {
        Long id = set.getId();
        SetContent content = catalog.content(set);
        if (target == ContentStatus.PUBLISHED) {
            PracticeCatalog.validate(set, content.editableRequest(set));
        }
        boolean announce = target == ContentStatus.PUBLISHED && !hasBeenLive(type, id);
        set.setContentStatus(target);
        entityManager.flush();
        AuditLog change = audit(admin, action, type, set, "Admin " + verb + " a " + type.setLabel() + ".");
        if (announce) {
            long publicationId = change.getId();
            learnerNotifications.newPracticeSet(type, id, () -> publishedTitle(type, id, publicationId));
        }
        return toDetail(type, set, content);
    }

    /** A live edit changes the title to announce. A later publication is responsible for its own announcement. */
    private Optional<String> publishedTitle(PracticeType type, Long id, long publicationId) {
        return directory.findPublished(type, id, true)
                .filter(set -> statusChanges(type, id, Pageable.ofSize(1)).stream()
                        .anyMatch(latest -> latest.id() == publicationId))
                .map(PracticeActivityContent::getTitle);
    }

    private AuditLog audit(SecurityUserDetails admin, String action, PracticeType type, PracticeActivityContent set,
            String description) {
        AuditTarget target = new AuditTarget(type.referenceType(), set.getId(), set.getTitle());
        return auditLogService.record(admin, action, target, description);
    }

    private AdminPracticeSetDetailResponse toDetail(PracticeType type, PracticeActivityContent set) {
        return toDetail(type, set, catalog.content(set));
    }

    private AdminPracticeSetDetailResponse toDetail(PracticeType type, PracticeActivityContent set, SetContent content) {
        PracticeSetRequest editable = content.editableRequest(set);
        List<AdminPracticeSetDetailResponse.HistoryEntry> history = auditLogRepository
                .findByTargetTypeAndTargetIdAndActionTypeInOrderByIdDesc(
                        type.referenceType(), set.getId(), HISTORY_ACTIONS.keySet(), Pageable.ofSize(10)).stream()
                .map(entry -> new AdminPracticeSetDetailResponse.HistoryEntry(
                        HISTORY_ACTIONS.get(entry.getActionType()), AuditLogService.actorName(entry), entry.getCreatedAt()))
                .collect(Collectors.toCollection(ArrayList::new));
        if (history.stream().noneMatch(entry -> "CREATED".equals(entry.action()))) {
            history.add(new AdminPracticeSetDetailResponse.HistoryEntry("CREATED", authorName(set), set.getCreatedAt()));
        }
        return new AdminPracticeSetDetailResponse(
                set.getId(),
                type,
                set.getTitle(),
                set.getLearningStage(),
                set.getHskLevel(),
                set.getXpReward(),
                set.getContentStatus(),
                set.getUpdatedAt(),
                authorName(set),
                completionRepository.countStudentsWhoPlayed(type, set.getId()),
                editable.items(),
                content.strokeCount(),
                content.characterStrokes(),
                history,
                revision(type, set, editable));
    }

    private String revision(PracticeType type, PracticeActivityContent set, PracticeSetRequest editable) {
        return receipts.fingerprint(List.of(type, set.getId(), set.getContentStatus(), editable));
    }

    private static String authorName(PracticeActivityContent set) {
        return set.getCreatedByUser() == null ? null : set.getCreatedByUser().getDisplayName();
    }
}
