package com.example.aichinese.service;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;
import java.util.function.BiFunction;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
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
import com.example.aichinese.service.support.SupportService;
import com.example.aichinese.util.AfterCommit;
import com.example.aichinese.util.ExceptionLogUtils;
import com.example.aichinese.util.PaginationUtils;

/**
 * In-app notifications (FRNOTIF01-02): writing them, the notifications page, the unread count, and marking them read
 * (one, all) or unread again (the Undo of "Mark all as read").
 */
@Service
public class NotificationService {

    private static final Logger log = LoggerFactory.getLogger(NotificationService.class);
    /** Maximum ids per notification update, undo or deletion batch. */
    private static final int STATUS_BATCH_SIZE = 1000;
    /** Recipients locked and persisted per REQUIRES_NEW transaction during bulk learner delivery. */
    private static final int DELIVERY_BATCH_SIZE = 200;

    private final NotificationRepository notificationRepository;
    private final TransactionTemplate notificationTransactionTemplate;
    private final UserRepository userRepository;

    public NotificationService(
            NotificationRepository notificationRepository,
            PlatformTransactionManager transactionManager,
            UserRepository userRepository) {
        this.notificationRepository = notificationRepository;
        this.notificationTransactionTemplate = new TransactionTemplate(transactionManager);
        this.notificationTransactionTemplate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        // A new record has no older notice to replace. At REPEATABLE READ that empty delete would lock the index gap all
        // new notices share, so two deliveries at the same moment would deadlock and one of them would be lost.
        this.notificationTransactionTemplate.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.userRepository = userRepository;
    }

    /**
     * Best-effort notification: written in a transaction of its own after the caller's transaction commits (at once
     * when there is none), so a failure is only logged and never fails or rolls back the caller.
     */
    public void safeCreateNotification(User recipient, Notification draft) {
        Long recipientId = recipient.getId();
        AfterCommit.run(() -> runBestEffort(() -> {
            // Account deletion removes notices too; single-account notices still allow inactive recipients (e.g.,
            // reactivation or review updates), whereas batch broadcasts/reminders in deliverInChunks skip inactive accounts.
            User lockedRecipient = userRepository.findWithReadLockById(recipientId).orElse(null);
            if (lockedRecipient != null && lockedRecipient.getDeletedAt() == null) {
                replaceUnread(List.of(recipientId), draft);
                draft.setUser(lockedRecipient);
                notificationRepository.save(draft);
            }
        }, exception -> log.warn("Notification creation failed for recipient user id {}: {}",
                recipientId, ExceptionLogUtils.safeSummary(exception))));
    }

    /**
     * Best-effort batch notification for multiple recipients: streams ascending user-id keyset slices after the caller
     * commits and locks each chunk in ascending id order under a single {@code REQUIRES_NEW} transaction per chunk,
     * avoiding both N+1 transactions and unbounded recipient-id lists in memory.
     */
    public void safeCreateNotifications(
            BiFunction<Long, Pageable, List<Long>> findNextRecipientIds,
            Supplier<Notification> draftSupplier,
            String logContext) {
        AfterCommit.run(() -> {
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
                List<Long> advancingIds = recipientIds.stream()
                        .filter(id -> id != null && id > cursor)
                        .distinct()
                        .sorted()
                        .toList();
                if (advancingIds.isEmpty()) {
                    return;
                }
                deliverInChunks(advancingIds, draftSupplier, logContext);
                if (recipientIds.size() < DELIVERY_BATCH_SIZE) {
                    return;
                }
                afterId = advancingIds.getLast();
            }
        });
    }

    /**
     * Called inside the transaction that also records the scheduled job's last processed recipient. A reminder replaces
     * the one before it that nobody has read: they say the same thing with an older number.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public int persistReminderBatch(NotificationType type, Map<Long, Notification> reminders) {
        if (reminders.isEmpty()) {
            return 0;
        }
        List<Long> recipientIds = reminders.keySet().stream().sorted().toList();
        List<User> recipients = userRepository.findWithReadLockByIdInOrderByIdAsc(recipientIds);
        notificationRepository.deleteUnreadOfType(recipientIds, type);
        return saveForActiveRecipients(recipients, user -> reminders.get(user.getId()));
    }

    /** Best-effort, once the caller's transaction commits: what this kind of reminder asked for is done. */
    public void safeWithdrawReminder(Long userId, NotificationType type) {
        AfterCommit.run(() -> runBestEffort(() -> notificationRepository.deleteUnreadOfType(List.of(userId), type),
                exception -> log.warn("Withdrawing a {} notification failed for user id {}: {}",
                        type, userId, ExceptionLogUtils.safeSummary(exception))));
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

    private void deliverInChunks(List<Long> orderedIds, Supplier<Notification> draftSupplier, String logContext) {
        PaginationUtils.forEachBatch(orderedIds, DELIVERY_BATCH_SIZE, chunk ->
                runBestEffort(() -> persistBatch(chunk, recipient -> draftSupplier.get()),
                        exception -> log.warn("Batch notification creation failed for {} ({} recipients): {}",
                                logContext, chunk.size(), ExceptionLogUtils.safeSummary(exception))));
    }

    private int persistBatch(List<Long> recipientIds, Function<User, Notification> buildNotification) {
        return saveForActiveRecipients(userRepository.findWithReadLockByIdInOrderByIdAsc(recipientIds), buildNotification);
    }

    private int saveForActiveRecipients(List<User> recipients, Function<User, Notification> buildNotification) {
        List<Notification> items = new ArrayList<>(recipients.size());
        for (User recipient : recipients) {
            if (AccountGuards.isAvailable(recipient)) {
                Notification item = buildNotification.apply(recipient);
                if (item != null) {
                    item.setUser(recipient);
                    items.add(item);
                }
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
            notificationRepository.deleteUnread(
                    recipientIds, notice.getTargetType(), notice.getTargetId(), notice.getTitle());
        }
    }

    /** Checks the target under its read lock before saving: deletion may have removed these notices since commit. */
    public void notifyActiveAdmins(
            Supplier<Notification> draftSupplier,
            String logContext,
            BooleanSupplier targetStillVisible) {
        saveForActiveAdmins(draftSupplier, logContext, null, targetStillVisible);
    }

    /**
     * Notifies every active admin when the target belongs to {@code targetUserId}. Locks {@code targetUserId} together
     * with the admin rows in ascending id order so concurrent account deletion can never deadlock with this callback.
     */
    public void notifyActiveAdminsForUserTarget(
            Supplier<Notification> draftSupplier,
            String logContext,
            Long targetUserId) {
        saveForActiveAdmins(draftSupplier, logContext, targetUserId, () -> true);
    }

    private void saveForActiveAdmins(
            Supplier<Notification> draftSupplier,
            String logContext,
            Long targetUserId,
            BooleanSupplier targetStillVisible) {
        AfterCommit.run(() -> runBestEffort(() -> {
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
            if (!targetStillVisible.getAsBoolean()) {
                return;
            }
            List<User> admins = adminIds.stream().map(lockedUsers::get).filter(Objects::nonNull).toList();
            saveForActiveRecipients(admins, admin -> draftSupplier.get());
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
        Notification notification = notificationRepository.findLockedByIdAndUserId(notificationId, currentUser.getUserId())
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Notification was not found."));

        boolean changed = notification.getNotificationStatus() == NotificationStatus.UNREAD;
        if (changed) {
            notification.setNotificationStatus(NotificationStatus.READ);
            notification.setReadAt(LocalDateTime.now());
        }

        return new NotificationResponse.ReadResult(toNotificationResponse(notification), changed);
    }

    /** Marks every unread notification of the user read; returns their ids (for the Undo, {@link #markUnread}). */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public List<Long> markAllAsRead(SecurityUserDetails currentUser) {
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
    public void deleteForAccount(Long userId, List<Long> requestIds, List<Long> reportIds) {
        forEachLockedBatch(userId, null, notificationRepository::deleteByIdIn);
        TreeSet<Long> ids = new TreeSet<>();
        PaginationUtils.forEachBatch(requestIds, STATUS_BATCH_SIZE,
                batch -> ids.addAll(notificationRepository.findIdsByTarget(SupportService.TARGET_TYPE, batch)));
        PaginationUtils.forEachBatch(reportIds, STATUS_BATCH_SIZE,
                batch -> ids.addAll(notificationRepository.findIdsByTarget(AiResponseReportService.TARGET_TYPE, batch)));
        deleteInOrder(List.copyOf(ids), null);
    }

    /** The admins need not look at a record any more. {@code learnerId}, whom it is about, keeps their own notices. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void withdrawAdminTask(String targetType, Long targetId, Long learnerId) {
        notificationRepository.deleteUnreadOfOthers(targetType, targetId, learnerId);
    }

    /** Takes back everyone's unread notices about a record: what they announced did not last. Read ones stay. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void withdrawUnread(String targetType, Long targetId) {
        deleteInOrder(notificationRepository.findIdsByTarget(targetType, List.of(targetId)), NotificationStatus.UNREAD);
    }

    /** Takes back one learner's unread notices about the lessons of a class. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void withdrawUnreadOfClass(Long userId, String lessonType, Long classId) {
        deleteInOrder(notificationRepository.findIdsAboutLessonsOfClass(userId, lessonType, classId), NotificationStatus.UNREAD);
    }

    private void deleteInOrder(List<Long> ids, NotificationStatus status) {
        PaginationUtils.forEachBatch(ids, STATUS_BATCH_SIZE, batch -> {
            List<Long> locked = notificationRepository.lockIdsInOrder(batch, status);
            if (!locked.isEmpty()) {
                notificationRepository.deleteByIdIn(locked);
            }
        });
    }

    /**
     * Marks the given notifications of the user unread again (the Undo of "Mark all as read"); ids of other users'
     * notifications, unknown ids and notifications already unread are left alone. Returns the ids it marked.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public List<Long> markUnread(SecurityUserDetails currentUser, Collection<Long> ids) {
        if (ids.size() > STATUS_BATCH_SIZE) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "Too many notifications to mark as unread at once.");
        }
        if (ids.isEmpty()) {
            return List.of();
        }
        Long userId = currentUser.getUserId();
        List<Long> candidates = notificationRepository.findIdsByUserIdAndStatusIn(
                userId, NotificationStatus.READ, ids);
        if (candidates.isEmpty()) {
            return List.of();
        }
        List<Long> read = notificationRepository.lockIdsInOrder(candidates, NotificationStatus.READ);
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
