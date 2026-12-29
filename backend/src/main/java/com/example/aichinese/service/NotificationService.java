package com.example.aichinese.service;

import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.BiFunction;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import java.util.stream.Gatherers;

import org.springframework.dao.DataAccessException;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.communication.NotificationPageResponse;
import com.example.aichinese.dto.communication.NotificationResponse;
import com.example.aichinese.dto.communication.NotificationUnreadCountResponse;
import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.NotificationStatus;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.NotificationRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.AccountGuards;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.util.AfterCommit;
import com.example.aichinese.util.ExceptionLogUtils;
import com.example.aichinese.util.PaginationUtils;

import lombok.extern.slf4j.Slf4j;

/**
 * In-app notifications (FRNOTIF01-02): writing them, the notifications page, the unread count, and marking them read
 * (one, all) or unread again (the Undo of "Mark all as read").
 */
@Slf4j
@Service
public class NotificationService {

    /** Maximum ids per internal update or deletion batch. */
    private static final int STATUS_BATCH_SIZE = 1000;
    /** Recipients locked and persisted per REQUIRES_NEW transaction during bulk learner delivery. */
    private static final int DELIVERY_BATCH_SIZE = 200;

    private final NotificationRepository notificationRepository;
    private final TransactionTemplate notificationTransactionTemplate;
    private final UserRepository userRepository;
    private final CurrentAccount currentAccount;
    private final JdbcClient jdbc;

    public NotificationService(
            NotificationRepository notificationRepository,
            PlatformTransactionManager transactionManager,
            UserRepository userRepository,
            CurrentAccount currentAccount,
            JdbcClient jdbc) {
        this.notificationRepository = notificationRepository;
        this.currentAccount = currentAccount;
        this.jdbc = jdbc;
        this.notificationTransactionTemplate = new TransactionTemplate(transactionManager);
        this.notificationTransactionTemplate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        // Notice delivery must see withdrawals committed while waiting for the recipient or target lock.
        this.notificationTransactionTemplate.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.userRepository = userRepository;
    }

    /**
     * Best-effort notification: written in a transaction of its own after the caller's transaction commits (at once
     * when there is none), so a failure is only logged and never fails or rolls back the caller.
     */
    public void safeCreateNotification(User recipient, Notification draft) {
        safeCreateNotification(recipient, draft, () -> true);
    }

    /** Check time-sensitive notices after locking the recipient, in the transaction that inserts the notice. */
    public void safeCreateNotification(User recipient, Notification draft, BooleanSupplier stillRelevant) {
        Long recipientId = recipient.getId();
        AfterCommit.runDatabaseWork(() -> runBestEffort(() -> {
            // Account deletion removes notices too; single-account notices still allow inactive recipients (e.g.,
            // reactivation or review updates), whereas broadcasts and reminders skip inactive accounts.
            User lockedRecipient = userRepository.findWithReadLockById(recipientId).orElse(null);
            if (lockedRecipient != null && lockedRecipient.getDeletedAt() == null && stillRelevant.getAsBoolean()) {
                replaceUnread(List.of(recipientId), draft);
                draft.setUser(lockedRecipient);
                notificationRepository.save(draft);
            }
        }, exception -> log.warn("Notification creation failed for recipient user id {}: {}",
                recipientId, ExceptionLogUtils.safeSummary(exception))));
    }

    /**
     * After commit, stream ascending recipient ids in bounded slices. Each batch gets its own transaction.
     * Build the notices after locking the accounts, omitting recipients for whom the news no longer applies.
     */
    public void safeCreateNotifications(
            BiFunction<Long, Pageable, List<Long>> findNextRecipientIds,
            Function<Set<Long>, Map<Long, Notification>> buildBatch,
            String logContext) {
        AfterCommit.runDatabaseWork(() -> {
            long afterId = 0L;
            Pageable slice = PageRequest.of(0, DELIVERY_BATCH_SIZE);
            while (true) {
                long cursor = afterId;
                List<Long> recipientIds = executeBestEffort(
                        () -> findNextRecipientIds.apply(cursor, slice),
                        exception -> log.warn("Notification recipient lookup failed for {}: {}",
                                logContext, ExceptionLogUtils.safeSummary(exception)));
                if (recipientIds == null || recipientIds.isEmpty()) {
                    return;
                }
                deliverBatch(recipientIds, buildBatch, logContext);
                if (recipientIds.size() < DELIVERY_BATCH_SIZE) {
                    return;
                }
                afterId = recipientIds.getLast();
            }
        });
    }

    /**
     * Inside the job's checkpoint transaction, lock accounts before loading current amounts, in the same order
     * as learner writes and account deletion. Replace only earlier unread reminders.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public int persistReminderBatch(NotificationType type, Collection<Long> candidates,
            Supplier<Map<Long, Notification>> loadReminders) {
        if (candidates.isEmpty()) {
            return 0;
        }
        List<Long> recipientIds = candidates.stream().sorted().toList();
        List<User> recipients = userRepository.findWithReadLockByIdInOrderByIdAsc(recipientIds);
        Map<Long, Notification> reminders = loadReminders.get();
        List<Long> replaced = recipientIds.stream().filter(reminders::containsKey).toList();
        if (replaced.isEmpty()) {
            return 0;
        }
        withdrawInOrder(notificationRepository.findReplaceableReminderIds(replaced, type));
        return saveForActiveRecipients(recipients, reminders::get);
    }

    /**
     * The learner's profile lock still excludes the reminder job. Capture the existing ids on this connection,
     * then withdraw only those ids after commit. A new goal or review can already have a new reminder.
     */
    public void safeWithdrawReminder(Long userId, NotificationType type) {
        List<Long> ids;
        try {
            ids = jdbc.sql("""
                    select id from notifications
                    where user_id = ? and (notification_status = 'UNREAD' or read_undoable) and notification_type = ?
                    order by id
                    """).params(userId, type.name()).query(Long.class).list();
        } catch (DataAccessException exception) {
            log.warn("Reminder lookup failed for user id {}: {}", userId, ExceptionLogUtils.safeSummary(exception));
            ExceptionLogUtils.debugOrigin(log, exception);
            return;
        }
        if (!ids.isEmpty()) {
            AfterCommit.runDatabaseWork(() -> runBestEffort(() -> withdrawInOrder(ids),
                    exception -> log.warn("Withdrawing a {} notification failed for user id {}: {}",
                            type, userId, ExceptionLogUtils.safeSummary(exception))));
        }
    }

    /** Builds an unsaved notification so callers can supply distinct per-recipient texts to batch delivery. */
    public static Notification draft(NotificationType type, String title, String message,
            String targetType, Long targetId, String targetPath) {
        Notification notification = new Notification();
        notification.setTitle(title);
        notification.setMessage(message);
        notification.setNotificationType(type);
        notification.setTargetType(targetType);
        notification.setTargetId(targetId);
        notification.setTargetPath(targetPath);
        return notification;
    }

    /** Each recipient needs a separate entity, even when the text of the announcement is the same. */
    public static Map<Long, Notification> drafts(Collection<Long> recipients, Supplier<Notification> draft) {
        return recipients.stream().collect(Collectors.toMap(Function.identity(), ignored -> draft.get()));
    }

    private void deliverBatch(List<Long> ids, Function<Set<Long>, Map<Long, Notification>> buildBatch, String logContext) {
        runBestEffort(() -> {
            List<User> recipients = userRepository.findWithReadLockByIdInOrderByIdAsc(ids);
            Map<Long, Notification> batch = buildBatch.apply(Set.copyOf(ids));
            saveForActiveRecipients(recipients, batch::get);
        }, exception -> log.warn("Batch notification creation failed for {} ({} recipients): {}",
                logContext, ids.size(), ExceptionLogUtils.safeSummary(exception)));
    }

    private int saveForActiveRecipients(List<User> recipients, Function<Long, Notification> draftForUser) {
        List<Notification> items = new ArrayList<>(recipients.size());
        for (User recipient : recipients) {
            if (!AccountGuards.isAvailable(recipient)) {
                continue;
            }
            Notification item = draftForUser.apply(recipient.getId());
            if (item != null) {
                item.setUser(recipient);
                items.add(item);
            }
        }
        if (!items.isEmpty()) {
            replaceUnread(items.stream().map(item -> item.getUser().getId()).toList(), items.getFirst());
            notificationRepository.saveAll(items);
        }
        return items.size();
    }

    /**
     * A lesson edited three times in an hour, or a request answered twice, is one thing to look at: the notice replaces
     * the one before it about the same record that nobody has read. Every notice of a batch is about the same record.
     */
    private void replaceUnread(List<Long> recipientIds, Notification notice) {
        if (notice.getTargetId() != null) {
            withdrawInOrder(notificationRepository.findReplaceableIds(
                    recipientIds, notice.getTargetType(), notice.getTargetId(), notice.getTitle()));
        }
    }

    /**
     * Lock all accounts in ascending id order, including the owner if the task can outlive their account.
     * Then recheck the task under its own read lock. An admin may have completed it since the caller committed.
     */
    public void notifyActiveAdmins(
            Supplier<Notification> draftSupplier,
            String logContext,
            Long targetUserId,
            BooleanSupplier taskStillOpen) {
        AfterCommit.runDatabaseWork(() -> runBestEffort(() -> {
            // Even a failed recipient lookup must leave the support request or AI report committed.
            List<Long> adminIds = userRepository.findActiveIdsByRoleName(RoleName.ADMIN);
            if (adminIds.isEmpty()) {
                return;
            }
            TreeSet<Long> sortedIds = new TreeSet<>(adminIds);
            if (targetUserId != null) {
                sortedIds.add(targetUserId);
            }
            Map<Long, User> lockedUsers = userRepository.findWithReadLockByIdInOrderByIdAsc(List.copyOf(sortedIds)).stream()
                    .collect(Collectors.toMap(User::getId, Function.identity()));
            if (targetUserId != null) {
                User targetUser = lockedUsers.get(targetUserId);
                if (targetUser == null || targetUser.getDeletedAt() != null) {
                    return;
                }
            }
            if (!taskStillOpen.getAsBoolean()) {
                return;
            }
            List<User> admins = adminIds.stream().map(lockedUsers::get).filter(Objects::nonNull).toList();
            saveForActiveRecipients(admins, ignored -> draftSupplier.get());
        }, exception -> log.warn("Admin notification creation failed for {}: {}",
                logContext, ExceptionLogUtils.safeSummary(exception))));
    }

    private void runBestEffort(Runnable work, Consumer<Exception> logFailure) {
        executeBestEffort(() -> {
            work.run();
            return null;
        }, logFailure);
    }

    private <T> T executeBestEffort(Supplier<T> work, Consumer<Exception> logFailure) {
        try {
            return notificationTransactionTemplate.execute(status -> work.get());
        } catch (Exception exception) {
            logFailure.accept(exception);
            ExceptionLogUtils.debugOrigin(log, exception);
            return null;
        }
    }

    /** Notifications page (FRNOTIF02): optional READ / UNREAD filter, newest first. */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public NotificationPageResponse getCurrentUserNotifications(
            SecurityUserDetails currentUser,
            NotificationStatus status,
            int page,
            int size) {
        Long userId = currentUser.getUserId();
        var counts = notificationRepository.countByStatus(userId);
        long total = switch (status) {
            case READ -> counts.read();
            case UNREAD -> counts.unread();
            case null -> counts.read() + counts.unread();
        };
        var rows = PaginationUtils.readPage(PaginationUtils.newestFirst(page, size), total,
                request -> notificationRepository.findByUserIdAndStatus(userId, status, request));
        return new NotificationPageResponse(PageResponse.from(rows, NotificationService::toNotificationResponse), counts);
    }

    @Transactional(readOnly = true)
    public NotificationUnreadCountResponse getUnreadCount(SecurityUserDetails currentUser) {
        return new NotificationUnreadCountResponse(notificationRepository.countUnread(currentUser.getUserId()));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public NotificationResponse.ReadResult markAsRead(SecurityUserDetails currentUser, Long notificationId) {
        currentAccount.lockForRead(currentUser);
        Notification notification = notificationRepository.findLockedByIdAndUserId(notificationId, currentUser.getUserId())
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Notification was not found."));

        boolean changed = notification.getNotificationStatus() == NotificationStatus.UNREAD;
        if (changed) {
            notification.setNotificationStatus(NotificationStatus.READ);
            notification.setReadAt(LocalDateTime.now());
            notification.setReadUndoable(true);
        }

        return new NotificationResponse.ReadResult(toNotificationResponse(notification), changed);
    }

    /** Marks every unread notification of the user read; returns their ids (for the Undo, {@link #markUnread}). */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public List<Long> markAllAsRead(SecurityUserDetails currentUser) {
        currentAccount.lockForRead(currentUser);
        List<Long> marked = new ArrayList<>();
        LocalDateTime readAt = LocalDateTime.now();
        forEachLockedBatch(currentUser.getUserId(), NotificationStatus.UNREAD, unread -> {
            notificationRepository.markLockedRead(unread, readAt);
            marked.addAll(unread);
        });
        return marked;
    }

    /** Advance by the selected ids even if another writer changed or removed the whole batch before the lock. */
    private void forEachLockedBatch(Long userId, NotificationStatus status, Consumer<List<Long>> action) {
        Pageable slice = PageRequest.of(0, STATUS_BATCH_SIZE);
        long afterId = 0;
        while (true) {
            List<Long> batch = notificationRepository.findIdsByUserIdAfter(userId, status, afterId, slice);
            if (batch.isEmpty()) {
                return;
            }
            List<Long> locked = notificationRepository.lockIdsInOrder(batch, status);
            if (!locked.isEmpty()) {
                action.accept(locked);
            }
            if (batch.size() < STATUS_BATCH_SIZE) {
                return;
            }
            afterId = batch.getLast();
        }
    }

    /** Remove the learner's own notices first, then admin notices about their records in global id order. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void deleteForAccount(Long userId, Map<String, List<Long>> targetIdsByType) {
        forEachLockedBatch(userId, null, notificationRepository::deleteByIdIn);
        TreeSet<Long> noticeIds = new TreeSet<>();
        targetIdsByType.forEach((type, ids) -> ids.stream().gather(Gatherers.windowFixed(STATUS_BATCH_SIZE))
                .forEach(batch -> noticeIds.addAll(notificationRepository.findIdsByTarget(type, batch))));
        forEachLocked(List.copyOf(noticeIds), notificationRepository::deleteByIdIn);
    }

    /** A dual-role account shares one inbox. Withdraw only the task that opens the admin workspace. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void withdrawAdminTask(String targetType, Long targetId, String adminPath) {
        withdrawInOrder(notificationRepository.findTaskIds(targetType, targetId, adminPath));
    }

    /** Withdraw a specific reply or status change without affecting other messages about the same request. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void withdrawForRecipient(Long userId, String targetType, Long targetId, String title) {
        withdrawInOrder(notificationRepository.findReplaceableIds(List.of(userId), targetType, targetId, title));
    }

    /** Takes back everyone's unread notices about a record: what they announced did not last. Read ones stay. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void withdrawUnread(String targetType, Long targetId) {
        withdrawInOrder(notificationRepository.findIdsByTarget(targetType, List.of(targetId)));
    }

    /** Takes back one learner's unread notices about the lessons of a class. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void withdrawUnreadOfClass(Long userId, String lessonType, Long classId) {
        withdrawInOrder(notificationRepository.findIdsAboutLessonsOfClass(userId, lessonType, classId));
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void withdrawCorrectedReviewReminders(Collection<String> itemRefs, LocalDateTime clearedAt) {
        withdrawInOrder(notificationRepository.findObsoleteReviewReminders(itemRefs, clearedAt));
    }

    /** Withdrawals and Undo take the same locks. Keep the history of a read, never revive a stale unread item. */
    private void withdrawInOrder(List<Long> ids) {
        forEachLocked(ids, locked -> {
            notificationRepository.deleteLockedUnread(locked);
            notificationRepository.retireLockedReads(locked);
        });
    }

    private void forEachLocked(List<Long> ids, Consumer<List<Long>> action) {
        ids.stream().gather(Gatherers.windowFixed(STATUS_BATCH_SIZE)).forEach(batch -> {
            List<Long> locked = notificationRepository.lockIdsInOrder(batch, null);
            if (!locked.isEmpty()) {
                action.accept(locked);
            }
        });
    }

    /**
     * Marks the given notifications of the user unread again (the Undo of "Mark all as read"); ids of other users'
     * notifications, unknown ids, withdrawn notices and notifications already unread are left alone.
     * Returns the ids it marked.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public List<Long> markUnread(SecurityUserDetails currentUser, Collection<Long> ids) {
        if (ids.isEmpty()) {
            return List.of();
        }
        currentAccount.lockForRead(currentUser);
        List<Long> candidates = notificationRepository.findReadIds(currentUser.getUserId(), ids);
        if (candidates.isEmpty()) {
            return List.of();
        }
        List<Long> read = notificationRepository.lockUndoableIdsInOrder(candidates);
        if (!read.isEmpty()) {
            notificationRepository.markLockedUnread(read, LocalDateTime.now());
        }
        return read;
    }

    private static NotificationResponse toNotificationResponse(Notification notification) {
        return new NotificationResponse(
                notification.getId(),
                notification.getTitle(),
                notification.getMessage(),
                notification.getNotificationType().name(),
                notification.getNotificationStatus().name(),
                notification.getTargetPath(),
                notification.getCreatedAt());
    }
}
