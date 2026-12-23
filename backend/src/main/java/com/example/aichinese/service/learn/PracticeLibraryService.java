package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.learn.AdminPracticeSetDetailResponse;
import com.example.aichinese.dto.learn.PracticeItemDto;
import com.example.aichinese.dto.learn.PracticeSetRequest;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.AuditLogRepository;
import com.example.aichinese.repository.LearningMistakeRepository;
import com.example.aichinese.repository.PracticeCompletionRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.learn.PracticeCatalog.SetContent;
import com.example.aichinese.util.TextUtils;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import lombok.RequiredArgsConstructor;

/**
 * The admin Practice library: every practice set of the six types (made by the MandarinSpark team; the activities of
 * class lessons are not practice sets). New sets start as drafts; publish, unpublish, archive and restore go live at
 * once and are audited, and a set's first publication tells the active learners ("New in Practice"). Archiving hides
 * a set from students and keeps their XP and progress, and puts away a draft nobody needs; a restored set is a draft
 * again, while the Undo of an archive puts it back as it was. The audit log (and so a set's History) keeps a new set, its status changes and the edits of
 * a published set; the edits of a draft are not audited.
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
    /** A set published and unpublished within this time was published by mistake. */
    private static final Duration SLIP = Duration.ofHours(1);
    private static final Set<String> STATUS_ACTIONS = Set.of(PUBLISH_ACTION, UNPUBLISH_ACTION, ARCHIVE_ACTION, RESTORE_ACTION);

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
        audit(admin, CREATE_ACTION, type, set, "Admin created the practice set \"" + set.getTitle() + "\" as a draft.");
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
        catalog.update(set, edited);
        entityManager.flush();
        clearCorrectedMistakes(type, set, content, catalog.content(set));
        if (set.getContentStatus() == ContentStatus.PUBLISHED) {
            audit(admin, UPDATE_ACTION, type, set,
                    "Admin edited the published practice set \"" + set.getTitle() + "\".");
        }
        return toDetail(type, set);
    }

    /**
     * Another answer to the same question corrects it. A learner's waiting mistake holds the old answer and could only
     * be cleared by repeating it, so it leaves the Revision list (without XP). Items replaced by other questions keep
     * theirs, and so do those whose old answer is still accepted (a full stop added, tiles split differently).
     */
    private void clearCorrectedMistakes(PracticeType type, PracticeActivityContent set, SetContent before, SetContent after) {
        Map<Object, List<String>> answers = after.items().stream().collect(Collectors.groupingBy(
                item -> question(type, item.data()), Collectors.mapping(PracticeLibraryService::answer, Collectors.toList())));
        List<String> corrected = before.items().stream()
                .filter(item -> {
                    List<String> now = answers.get(question(type, item.data()));
                    return now != null && now.stream().noneMatch(answer -> LearnAnswers.matches(answer, answer(item)));
                })
                .map(item -> PracticeService.mistakeRef(type, set, item)).toList();
        if (!corrected.isEmpty()) {
            mistakeRepository.clearWaiting(corrected, clock.serverNow());
        }
    }

    /** The meaning is the answer of the activities that aren't checked (Flashcards). */
    private static String answer(PracticeCatalog.Item item) {
        GradableItem gradable = item.gradable();
        return gradable == null ? item.data().meaning() : gradable.answer();
    }

    /** What the learner is asked, without the answer. */
    private static Object question(PracticeType type, PracticeItemDto item) {
        return switch (type) {
            case LISTENING -> Arrays.asList(item.audioText(), item.prompt());
            case DRAG_DROP, TYPING -> TextUtils.normalizeAnswerText(item.meaning());
            case FLASHCARDS, MATCHING, TRACING -> TextUtils.normalizeAnswerText(item.hanzi());
        };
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
        boolean firstPublication = !hasBeenLive(type, id);
        AdminPracticeSetDetailResponse published =
                changeStatus(admin, type, set, ContentStatus.PUBLISHED, PUBLISH_ACTION, "published");
        if (firstPublication) {
            learnerNotifications.newPracticeSet(type, set);
        }
        return published;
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
            learnerNotifications.newPracticeSetUndone(type, id);
        }
        return draft;
    }

    /**
     * Whether learners could play the set before. Delivery records can disappear with a learner's account, so the audit
     * log says: a set made here was live once it was published, unless that was taken back within the hour; a seeded
     * one, without a creation entry, when anything has happened to it.
     */
    private boolean hasBeenLive(PracticeType type, Long id) {
        if (recentActions(type, id, Set.of(CREATE_ACTION), 1).isEmpty()) {
            return !recentStatusChanges(type, id, 1).isEmpty();
        }
        // Newest first, so every publication that was taken back follows the entry that did it.
        List<AuditLog> changes = auditLogRepository.findByTargetTypeAndTargetIdAndActionTypeInOrderByIdDesc(
                type.referenceType(), id, Set.of(PUBLISH_ACTION, UNPUBLISH_ACTION), Pageable.unpaged());
        for (int index = 0; index < changes.size(); index += 2) {
            if (index + 1 == changes.size() || !tookBack(changes.get(index), changes.get(index + 1))) {
                return true;
            }
        }
        return false;
    }

    private static boolean tookBack(AuditLog unpublished, AuditLog published) {
        return UNPUBLISH_ACTION.equals(unpublished.getActionType()) && PUBLISH_ACTION.equals(published.getActionType())
                && unpublished.getCreatedAt().isBefore(published.getCreatedAt().plus(SLIP));
    }

    /** Archives a published set, or a draft the team no longer needs (it never has to go live for that). */
    public AdminPracticeSetDetailResponse archive(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = lockSet(type, id, expectedUpdatedAt);
        if (set.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "This set is already archived.");
        }
        return changeStatus(admin, type, set, ContentStatus.ARCHIVED, ARCHIVE_ACTION, "archived");
    }

    private List<String> recentStatusChanges(PracticeType type, Long id, int count) {
        return recentActions(type, id, STATUS_ACTIONS, count);
    }

    private List<String> recentActions(PracticeType type, Long id, Set<String> actions, int count) {
        return auditLogRepository.findRecentActions(type.referenceType(), id, actions, Pageable.ofSize(count));
    }

    /** A restored set comes back as a draft (A4.19): an admin checks it and publishes it again. */
    public AdminPracticeSetDetailResponse restore(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = requireArchived(type, id, expectedUpdatedAt);
        return changeStatus(admin, type, set, ContentStatus.DRAFT, RESTORE_ACTION, "restored");
    }

    /**
     * The Undo of Archive: the set goes back to what it was before (published, or a draft), unlike Restore, which
     * always makes a draft. Published again, it is audited as published; learners are not told of it again.
     */
    public AdminPracticeSetDetailResponse unarchive(SecurityUserDetails admin, PracticeType type, Long id,
            Instant expectedUpdatedAt) {
        PracticeActivityContent set = requireArchived(type, id, expectedUpdatedAt);
        // An archived set's latest status change is always its archiving; the one before says what it was. Without one
        // a set made here was still a draft, and a seeded one was published.
        List<String> recent = recentActions(type, id,
                Set.of(CREATE_ACTION, PUBLISH_ACTION, UNPUBLISH_ACTION, ARCHIVE_ACTION, RESTORE_ACTION), 2);
        return recent.size() > 1 && !PUBLISH_ACTION.equals(recent.get(1))
                ? changeStatus(admin, type, set, ContentStatus.DRAFT, RESTORE_ACTION, "undid the archiving of")
                : changeStatus(admin, type, set, ContentStatus.PUBLISHED, PUBLISH_ACTION, "undid the archiving of");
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
        set.setContentStatus(target);
        entityManager.flush();
        audit(admin, action, type, set, "Admin " + verb + " the practice set \"" + set.getTitle() + "\".");
        return toDetail(type, set);
    }

    private void audit(SecurityUserDetails admin, String action, PracticeType type, PracticeActivityContent set,
            String description) {
        auditLogService.record(admin, action, new AuditTarget(type.referenceType(), set.getId(), set.getTitle()), description);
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
