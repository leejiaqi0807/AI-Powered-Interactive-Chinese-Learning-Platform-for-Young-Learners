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
import java.util.stream.Collectors;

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
        User author = currentAccount.require(admin);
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
        PracticeActivityContent set = lockSet(type, id, null);
        if (set.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(CONFLICT, "Restore this set before you edit it.");
        }
        SetContent content = catalog.content(set);
        PracticeSetRequest current = content.editableRequest(set);
        PracticeSetRequest edited = PracticeCatalog.editableFields(type, request);
        if (current.equals(edited)) {
            return toDetail(type, set, content, current);
        }
        if (expectedRevision != null && !expectedRevision.equals(revision(type, set, current))) {
            throw new ResponseStatusException(CONFLICT, "This activity changed while you were editing it.");
        }
        // Snapshot questions before overwriting their rows. A title or level change cannot affect Revision.
        Map<String, GradableItem> before = current.items().equals(edited.items()) ? Map.of() : questions(type, content);
        catalog.update(set, edited);
        entityManager.flush();
        SetContent saved = catalog.content(set);
        if (!before.isEmpty()) {
            correctWaitingMistakes(type, set, before, questions(type, saved));
        }
        if (set.getContentStatus() == ContentStatus.PUBLISHED) {
            audit(admin, UPDATE_ACTION, type, set, "Admin edited a published " + type.setLabel() + ".");
        }
        return toDetail(type, set, saved, saved.editableRequest(set));
    }

    /** The items as Revision asks them, by key; characters to trace are not asked there. */
    private static Map<String, GradableItem> questions(PracticeType type, SetContent content) {
        Map<String, GradableItem> questions = new LinkedHashMap<>();
        for (Item item : content.items()) {
            GradableItem question = type == PracticeType.FLASHCARDS
                    ? PracticeCatalog.flashcardQuestion(content, item) : item.gradable();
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
        List<GradableItem> added = after.keySet().stream().filter(key -> !before.containsKey(key)).map(after::get).toList();
        List<String> corrected = new ArrayList<>();
        before.forEach((key, old) -> {
            String itemRef = PracticeService.mistakeRef(type, set, key);
            GradableItem now = after.get(key);
            if (now == null) {
                if (added.stream().anyMatch(item -> corrects(type, item, old))) {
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
     * listening question the word can be in the audio, the wording and the answers at once: one part that stayed is enough.
     */
    private static boolean corrects(PracticeType type, GradableItem item, GradableItem old) {
        boolean sameAnswer = item.isCorrect(old.answer());
        return switch (type) {
            case LISTENING -> sameAnswer || LearnAnswers.matches(item.audioText(), old.audioText())
                    || LearnAnswers.matches(item.prompt(), old.prompt()) || wrongAnswers(item).equals(wrongAnswers(old));
            case DRAG_DROP, TYPING -> LearnAnswers.matches(item.meaning(), old.meaning()) != sameAnswer;
            case FLASHCARDS, MATCHING, TRACING -> LearnAnswers.matches(item.hanzi(), old.hanzi()) != sameAnswer;
        };
    }

    private static Set<String> wrongAnswers(GradableItem question) {
        return question.options().stream().map(ChoiceOptionDto::text).filter(text -> !question.isCorrect(text))
                .map(LearnAnswers::normalize).collect(Collectors.toSet());
    }

    public AdminPracticeSetDetailResponse publish(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = lockSet(type, id, expectedUpdatedAt);
        if (set.getContentStatus() == ContentStatus.PUBLISHED) {
            throw new ResponseStatusException(BAD_REQUEST, "This set is already published.");
        }
        if (set.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "Restore this set instead of publishing it.");
        }
        return changeStatus(admin, type, set, ContentStatus.PUBLISHED, PUBLISH_ACTION, "published");
    }

    /**
     * Back to draft: hidden from students until it is published again. When that takes a first publication back at once
     * (the Undo of Publish), its announcement is taken back too, and the next publication announces the set.
     */
    public AdminPracticeSetDetailResponse unpublish(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = lockSet(type, id, expectedUpdatedAt);
        if (set.getContentStatus() != ContentStatus.PUBLISHED) {
            throw new ResponseStatusException(BAD_REQUEST, "Only a published set can be unpublished.");
        }
        AdminPracticeSetDetailResponse draft =
                changeStatus(admin, type, set, ContentStatus.DRAFT, UNPUBLISH_ACTION, "unpublished");
        if (!hasBeenLive(type, id)) {
            learnerNotifications.practiceSetWithdrawn(type, id);
        }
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
        PracticeActivityContent set = lockSet(type, id, expectedUpdatedAt);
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

    /** A restored set comes back as a draft (A4.19): an admin checks it and publishes it again. */
    public AdminPracticeSetDetailResponse restore(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = requireArchived(type, id, expectedUpdatedAt);
        return changeStatus(admin, type, set, ContentStatus.DRAFT, RESTORE_ACTION, "restored");
    }

    /**
     * The Undo of Archive: the set goes back to what it was before (published, or a draft), unlike Restore, which
     * always makes a draft. Published again, it is audited as published; learners are not told of it again, unless it
     * was archived within the hour of its first publication, which took that and its announcement back.
     */
    public AdminPracticeSetDetailResponse unarchive(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = requireArchived(type, id, expectedUpdatedAt);
        // An archived set's latest status change is always its archiving; the one before says what it was. Without one
        // a set made here was still a draft, and a seeded one was published.
        List<Action> recent = statusChanges(type, id, Pageable.ofSize(2));
        if (recent.size() > 1 && !PUBLISH_ACTION.equals(recent.get(1).type())) {
            return changeStatus(admin, type, set, ContentStatus.DRAFT, RESTORE_ACTION, "undid the archiving of");
        }
        return changeStatus(admin, type, set, ContentStatus.PUBLISHED, PUBLISH_ACTION, "undid the archiving of");
    }

    private PracticeActivityContent requireArchived(PracticeType type, Long id, Instant expectedUpdatedAt) {
        PracticeActivityContent set = lockSet(type, id, expectedUpdatedAt);
        if (set.getContentStatus() != ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "Only an archived set can be restored.");
        }
        return set;
    }

    /** Check platform ownership first, then reload the latest committed state under the set's write lock. */
    private PracticeActivityContent lockSet(PracticeType type, Long id, Instant expectedUpdatedAt) {
        PracticeActivityContent set = directory.require(type, id);
        entityManager.refresh(set, LockModeType.PESSIMISTIC_WRITE);
        if (expectedUpdatedAt != null && !set.matchesUpdateTime(expectedUpdatedAt)) {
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
        PracticeSetRequest fields = content.editableRequest(set);
        if (target == ContentStatus.PUBLISHED) {
            PracticeCatalog.validate(set, fields);
        }
        boolean announce = target == ContentStatus.PUBLISHED && !hasBeenLive(type, id);
        set.setContentStatus(target);
        entityManager.flush();
        AuditLog change = audit(admin, action, type, set, "Admin " + verb + " a " + type.setLabel() + ".");
        if (announce) {
            long publicationId = change.getId();
            learnerNotifications.newPracticeSet(type, id, () -> publishedTitle(type, id, publicationId));
        }
        return toDetail(type, set, content, fields);
    }

    /** A live edit changes the title to announce. A later publication is responsible for its own announcement. */
    private Optional<String> publishedTitle(PracticeType type, Long id, long publicationId) {
        var current = directory.find(type, id, true);
        if (current.isEmpty() || current.get().getContentStatus() != ContentStatus.PUBLISHED) {
            return Optional.empty();
        }
        List<Action> latest = statusChanges(type, id, Pageable.ofSize(1));
        return !latest.isEmpty() && latest.getFirst().id() == publicationId
                ? Optional.of(current.get().getTitle()) : Optional.empty();
    }

    private AuditLog audit(SecurityUserDetails admin, String action, PracticeType type, PracticeActivityContent set,
            String description) {
        AuditTarget target = new AuditTarget(type.referenceType(), set.getId(), set.getTitle());
        return auditLogService.record(admin, action, target, description);
    }

    private AdminPracticeSetDetailResponse toDetail(PracticeType type, PracticeActivityContent set) {
        SetContent content = catalog.content(set);
        return toDetail(type, set, content, content.editableRequest(set));
    }

    private AdminPracticeSetDetailResponse toDetail(PracticeType type, PracticeActivityContent set,
            SetContent content, PracticeSetRequest editable) {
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
