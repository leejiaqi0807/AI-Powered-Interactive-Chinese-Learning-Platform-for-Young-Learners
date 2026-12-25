package com.example.aichinese;

import static com.example.aichinese.support.TestPrincipals.userWithRoles;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.LongStream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Captor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;

import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.NotificationStatus;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.NotificationRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AiResponseReportService;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.learn.LearnerNotifications;
import com.example.aichinese.service.support.SupportService;

/**
 * Unit coverage for {@code NotificationService}: the fail-safe {@code safeCreateNotification} path (independent
 * transaction, sanitised log), notifying the active admins, and "Mark all as read" with its Undo (the ids it marked,
 * marked unread again) across repository batches.
 */
@ExtendWith({ OutputCaptureExtension.class, MockitoExtension.class })
class NotificationServiceTests {

    private static final long USER_ID = 1L;
    private static final int BATCH = 1000;
    private static final int DELIVERY_BATCH = 200;

    @Mock
    private NotificationRepository notificationRepository;
    @Mock
    private UserRepository userRepository;
    @Mock
    private PlatformTransactionManager transactionManager;
    @Mock
    private TransactionStatus transactionStatus;
    @Mock
    private JdbcClient jdbc;
    @InjectMocks
    private LearnerNotifications announcements;

    private final SecurityUserDetails learner =
            new SecurityUserDetails(user(USER_ID, RoleName.STUDENT, true), true, "session-1");
    private NotificationService service;

    @Captor
    private ArgumentCaptor<Iterable<Notification>> savedBatch;

    @BeforeEach
    void createService() {
        service = new NotificationService(notificationRepository, transactionManager, userRepository, jdbc);
    }

    private void stubTransaction() {
        when(transactionManager.getTransaction(any(TransactionDefinition.class))).thenReturn(transactionStatus);
    }

    /** The frontend expands every PracticeType into these labels when checking the notification translations. */
    @ParameterizedTest
    @EnumSource(PracticeType.class)
    void practiceNotificationsKeepTheTranslatedTextAndLinkToTheRightSet(PracticeType type) {
        Notification notice = LearnerNotifications.newPracticeSetDraft(type, 17L, "校园");
        String activity = type.name().toLowerCase(Locale.ROOT);
        String slug = activity.replace('_', '-');
        assertThat(notice.getMessage()).isEqualTo("A new " + activity.replace("_", " & ") + " set is ready: “校园”.");
        assertThat(notice.getTargetPath()).isEqualTo("/student/practice/" + slug + "?set=17");
        assertThat(PracticeType.tryFrom(slug)).contains(type);
    }

    @Test
    void aFailedAudienceLookupCannotRollBackLessonPublication(CapturedOutput output) {
        when(jdbc.sql(any(String.class))).thenThrow(new DataAccessResourceFailureException("unavailable token=secret"));

        announcements.lessonUpdated(7L, 42L);

        assertThat(output).contains("Notification lookup failed for lesson 42").doesNotContain("token=secret");
    }

    @Test
    void aFailedReminderLookupDoesNotRollBackLearnerProgress(CapturedOutput output) {
        when(jdbc.sql(any(String.class))).thenThrow(new DataAccessResourceFailureException("unavailable token=secret"));

        service.safeWithdrawReminder(USER_ID, NotificationType.DAILY_GOAL_REMINDER);

        verifyNoInteractions(transactionManager, notificationRepository);
        assertThat(output).contains("Reminder lookup failed for user id " + USER_ID).doesNotContain("token=secret");
    }

    @Test
    void safeCreateNotificationDoesNotPropagateNotificationFailures(CapturedOutput output) {
        stubTransaction();
        when(notificationRepository.save(any(Notification.class)))
                .thenThrow(new RuntimeException("notification store failed token=secret-token"));
        User recipient = user(77L, RoleName.ADMIN, true);
        when(userRepository.findWithReadLockById(recipient.getId())).thenReturn(Optional.of(recipient));

        assertThatCode(() -> service.safeCreateNotification(
                recipient, NotificationService.draft(NotificationType.SYSTEM, "Test notification",
                        "This notification should fail safely.", null, null, "/admin")))
                .doesNotThrowAnyException();

        ArgumentCaptor<TransactionDefinition> definition = ArgumentCaptor.forClass(TransactionDefinition.class);
        verify(transactionManager).getTransaction(definition.capture());
        assertThat(definition.getValue().getPropagationBehavior())
                .isEqualTo(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        verify(notificationRepository).save(any(Notification.class));
        verify(transactionManager).rollback(transactionStatus);
        assertThat(output)
                .contains("Notification creation failed for recipient user id 77: RuntimeException")
                .contains("token=[REDACTED]")
                .doesNotContain("secret-token")
                .doesNotContain("at com.example.aichinese");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void onlyActiveAdminsAreNotifiedWhileTheTargetIsVisible(boolean targetVisible) {
        stubTransaction();
        User active = user(2L, RoleName.ADMIN, true);
        User deactivated = user(4L, RoleName.ADMIN, false);
        when(userRepository.findActiveIdsByRoleName(RoleName.ADMIN))
                .thenReturn(List.of(active.getId(), deactivated.getId()));
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(List.of(2L, 4L)))
                .thenReturn(List.of(active, deactivated));

        service.notifyActiveAdmins(
                () -> NotificationService.draft(NotificationType.SUPPORT_REQUEST, "New support request", "#1042",
                        "SupportRequest", 9L, "/admin/support?request=9"),
                "SupportRequest:9", null, () -> targetVisible);

        if (targetVisible) {
            verify(notificationRepository).saveAll(savedBatch.capture());
            assertThat(savedBatch.getValue()).extracting(Notification::getUser).containsExactly(active);
        } else {
            verify(notificationRepository, never()).saveAll(any());
        }
    }

    @Test
    void failedAdminLookupRollsBackOnlyTheNotification(CapturedOutput output) {
        stubTransaction();
        when(userRepository.findActiveIdsByRoleName(RoleName.ADMIN))
                .thenThrow(new IllegalStateException("Recipient lookup unavailable"));

        assertThatCode(() -> service.notifyActiveAdmins(
                () -> NotificationService.draft(NotificationType.SUPPORT_REQUEST, "New support request", "#1042",
                        "SupportRequest", 9L, "/admin/support?request=9"),
                "SupportRequest:9", null, () -> true))
                .doesNotThrowAnyException();

        verify(transactionManager).rollback(transactionStatus);
        verifyNoInteractions(notificationRepository);
        assertThat(output).contains("Admin notification creation failed for SupportRequest:9");
    }

    @Test
    void adminNotificationsLockAdminsAndOwnerInAscendingIdOrder() {
        stubTransaction();
        User targetStudent = user(3L, RoleName.STUDENT, true);
        User adminHigh = user(10L, RoleName.ADMIN, true);
        User adminLow = user(1L, RoleName.ADMIN, true);
        when(userRepository.findActiveIdsByRoleName(RoleName.ADMIN)).thenReturn(List.of(10L, 1L));
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(List.of(1L, 3L, 10L)))
                .thenReturn(List.of(adminLow, targetStudent, adminHigh));

        service.notifyActiveAdmins(
                () -> NotificationService.draft(NotificationType.ADMIN_TASK, "AI report needs review", "Report",
                        "AI_RESPONSE_REPORT", 55L, "/admin/ai?report=55"),
                "AI_RESPONSE_REPORT:55", 3L, () -> true);

        verify(userRepository).findWithReadLockByIdInOrderByIdAsc(List.of(1L, 3L, 10L));
        verify(notificationRepository).saveAll(savedBatch.capture());
        assertThat(savedBatch.getValue()).extracting(Notification::getUser).containsExactly(adminHigh, adminLow);
    }

    @Test
    void adminNotificationsAreSkippedWhenTheOwnerWasDeleted() {
        stubTransaction();
        User deletedStudent = user(3L, RoleName.STUDENT, false);
        deletedStudent.setDeletedAt(LocalDateTime.now().minusMinutes(1));
        User admin = user(1L, RoleName.ADMIN, true);
        when(userRepository.findActiveIdsByRoleName(RoleName.ADMIN)).thenReturn(List.of(1L));
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(List.of(1L, 3L)))
                .thenReturn(List.of(admin, deletedStudent));

        service.notifyActiveAdmins(
                () -> NotificationService.draft(NotificationType.ADMIN_TASK, "AI report needs review", "Report",
                        "AI_RESPONSE_REPORT", 55L, "/admin/ai?report=55"),
                "AI_RESPONSE_REPORT:55", 3L, () -> true);

        verify(notificationRepository, never()).saveAll(any());
    }

    @Test
    void persistReminderBatchSavesOnlyActiveRecipientsWithTheirOwnMessages() {
        User first = user(11L, RoleName.STUDENT, true);
        User second = user(12L, RoleName.STUDENT, true);
        User inactive = user(13L, RoleName.STUDENT, false);
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(List.of(11L, 12L, 13L)))
                .thenReturn(List.of(first, second, inactive));
        Map<Long, Notification> drafts = Map.of(
                11L, NotificationService.draft(NotificationType.DAILY_GOAL_REMINDER, "Daily goal reminder",
                        "You are 10 XP away from today's goal.", null, null, "/student/learn"),
                12L, NotificationService.draft(NotificationType.DAILY_GOAL_REMINDER, "Daily goal reminder",
                        "You are 5 XP away from today's goal.", null, null, "/student/learn"),
                13L, NotificationService.draft(NotificationType.DAILY_GOAL_REMINDER, "Daily goal reminder",
                        "Inactive learner should be skipped.", null, null, "/student/learn"));

        assertThat(service.persistReminderBatch(NotificationType.DAILY_GOAL_REMINDER, drafts.keySet(), () -> drafts))
                .isEqualTo(2);

        // An unread reminder from before says the same with an older number.
        verify(notificationRepository).deleteUnreadOfType(List.of(11L, 12L, 13L), NotificationType.DAILY_GOAL_REMINDER);
        verify(notificationRepository).saveAll(savedBatch.capture());
        assertThat(savedBatch.getValue())
                .extracting(n -> n.getUser().getId(), Notification::getMessage)
                .containsExactlyInAnyOrder(
                        tuple(11L, "You are 10 XP away from today's goal."),
                        tuple(12L, "You are 5 XP away from today's goal."));
    }

    private static Map<Long, Notification> lessonNotices(Set<Long> recipients) {
        return NotificationService.drafts(recipients,
                () -> LearnerNotifications.lessonUpdatedDraft(7L, "Greetings", 42L, "Hello"));
    }

    @Test
    void safeCreateNotificationsDeliversMultipleKeysetSlicesAndAdvancesCursor() {
        stubTransaction();
        List<Long> firstSliceIds = LongStream.rangeClosed(1, DELIVERY_BATCH).boxed().toList();
        List<Long> secondSliceIds = List.of(201L, 202L);
        User activeSecond = user(201L, RoleName.STUDENT, true);
        User inactiveSecond = user(202L, RoleName.STUDENT, false);
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(firstSliceIds)).thenReturn(activeLearners(firstSliceIds));
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(secondSliceIds))
                .thenReturn(List.of(activeSecond, inactiveSecond));

        List<Long> seenCursors = new ArrayList<>();
        service.safeCreateNotifications((afterId, pageable) -> {
            seenCursors.add(afterId);
            assertThat(pageable.getPageSize()).isEqualTo(DELIVERY_BATCH);
            if (afterId == 0L) {
                return firstSliceIds;
            }
            if (afterId == DELIVERY_BATCH) {
                return secondSliceIds;
            }
            throw new AssertionError("Unexpected cursor " + afterId);
        }, NotificationServiceTests::lessonNotices, "LESSON:42");

        assertThat(seenCursors).containsExactly(0L, (long) DELIVERY_BATCH);
        verify(notificationRepository, times(2)).saveAll(savedBatch.capture());
        assertThat(savedBatch.getAllValues().get(0)).hasSize(DELIVERY_BATCH);
        assertThat(savedBatch.getAllValues().get(1)).extracting(Notification::getUser).containsExactly(activeSecond);
    }

    @Test
    void safeCreateNotificationsRollsBackAndLogsRedactedSummaryOnLookupFailure(CapturedOutput output) {
        stubTransaction();

        assertThatCode(() -> service.safeCreateNotifications((afterId, pageable) -> {
            throw new RuntimeException("recipient query failed token=secret-broadcast-token");
        }, NotificationServiceTests::lessonNotices, "LESSON:99"))
                .doesNotThrowAnyException();

        verify(transactionManager).rollback(transactionStatus);
        verifyNoInteractions(notificationRepository);
        assertThat(output)
                .contains("Notification recipient lookup failed for LESSON:99: RuntimeException")
                .contains("token=[REDACTED]")
                .doesNotContain("secret-broadcast-token");
    }

    @Test
    void safeCreateNotificationsStopsWhenCursorDoesNotAdvance() {
        stubTransaction();
        List<Long> fullSlice = LongStream.rangeClosed(1, DELIVERY_BATCH).boxed().toList();
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(fullSlice)).thenReturn(activeLearners(fullSlice));
        AtomicInteger lookups = new AtomicInteger();

        service.safeCreateNotifications((afterId, pageable) -> {
            if (lookups.incrementAndGet() > 3) {
                throw new AssertionError("Non-advancing cursor looped past termination guard.");
            }
            return fullSlice;
        }, NotificationServiceTests::lessonNotices, "LESSON:stalled");

        assertThat(lookups.get()).isEqualTo(2);
        verify(notificationRepository, times(1)).saveAll(any());
    }

    @Test
    void safeCreateNotificationsIsolatesFailingChunkSoLaterChunksStillDeliver(CapturedOutput output) {
        stubTransaction();
        List<Long> firstChunk = LongStream.rangeClosed(1, DELIVERY_BATCH).boxed().toList();
        List<Long> secondChunk = LongStream.rangeClosed(DELIVERY_BATCH + 1, DELIVERY_BATCH * 2L).boxed().toList();
        List<Long> oversizedSlice = new ArrayList<>(secondChunk.reversed());
        oversizedSlice.addAll(firstChunk.reversed());
        oversizedSlice.add(3L);
        oversizedSlice.add(0L);
        oversizedSlice.add(null);
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(firstChunk)).thenReturn(activeLearners(firstChunk));
        when(userRepository.findWithReadLockByIdInOrderByIdAsc(secondChunk)).thenReturn(activeLearners(secondChunk));
        when(notificationRepository.saveAll(any()))
                .thenThrow(new RuntimeException("chunk failed token=secret-chunk"))
                .thenAnswer(invocation -> invocation.getArgument(0));

        AtomicInteger slices = new AtomicInteger();
        assertThatCode(() -> service.safeCreateNotifications((afterId, pageable) ->
                slices.getAndIncrement() == 0 ? oversizedSlice : List.of(),
                ids -> NotificationService.drafts(ids, () -> NotificationService.draft(
                        NotificationType.NEW_PRACTICE_SET, "New set", "Ready.", null, null, null)), "SET:12"))
                .doesNotThrowAnyException();

        verify(notificationRepository, times(2)).saveAll(savedBatch.capture());
        assertThat(savedBatch.getAllValues().get(1)).hasSize(DELIVERY_BATCH);
        verify(transactionManager).rollback(transactionStatus);
        assertThat(output)
                .contains("Batch notification creation failed for SET:12 (200 recipients): RuntimeException")
                .contains("token=[REDACTED]")
                .doesNotContain("secret-chunk");
    }

    @Test
    void deletionLooksUpTargetsInBatchesThenLocksTheirNoticesInGlobalOrder() {
        List<Long> requests = LongStream.rangeClosed(1, BATCH + 1).boxed().toList();
        List<Long> first = requests.subList(0, BATCH);
        List<Long> last = List.of(BATCH + 1L);
        when(notificationRepository.findIdsByUserIdAfter(eq(USER_ID), eq(null), eq(0L), any())).thenReturn(List.of());
        when(notificationRepository.findIdsByTarget(SupportService.TARGET_TYPE, first)).thenReturn(last);
        when(notificationRepository.findIdsByTarget(SupportService.TARGET_TYPE, last)).thenReturn(List.of(1L));
        when(notificationRepository.findIdsByTarget(AiResponseReportService.TARGET_TYPE, List.of(42L))).thenReturn(first);
        when(notificationRepository.lockIdsInOrder(first, null)).thenReturn(first);
        when(notificationRepository.lockIdsInOrder(last, null)).thenReturn(last);

        service.deleteForAccount(USER_ID, Map.of(
                SupportService.TARGET_TYPE, requests,
                AiResponseReportService.TARGET_TYPE, List.of(42L)));

        var order = inOrder(notificationRepository);
        order.verify(notificationRepository).lockIdsInOrder(first, null);
        order.verify(notificationRepository).deleteByIdIn(first);
        order.verify(notificationRepository).lockIdsInOrder(last, null);
        order.verify(notificationRepository).deleteByIdIn(last);
    }

    /** Every unread notification is marked read, batch after batch, and their ids come back for the Undo. */
    @Test
    void markAllAsReadMarksEveryBatchAndReturnsTheIds() {
        List<Long> ids = LongStream.rangeClosed(1, BATCH + 3).boxed().toList();
        List<Long> firstBatch = ids.subList(0, BATCH);
        List<Long> secondBatch = ids.subList(BATCH, ids.size());
        when(notificationRepository.findIdsByUserIdAfter(eq(USER_ID), eq(NotificationStatus.UNREAD), eq(0L), any())).thenReturn(firstBatch);
        when(notificationRepository.findIdsByUserIdAfter(eq(USER_ID), eq(NotificationStatus.UNREAD), eq((long) BATCH), any())).thenReturn(secondBatch);
        when(notificationRepository.lockIdsInOrder(firstBatch, NotificationStatus.UNREAD)).thenReturn(firstBatch);
        when(notificationRepository.lockIdsInOrder(secondBatch, NotificationStatus.UNREAD)).thenReturn(secondBatch);

        List<Long> marked = service.markAllAsRead(learner);

        assertThat(marked).containsExactlyElementsOf(ids);
        ArgumentCaptor<LocalDateTime> readAt = ArgumentCaptor.forClass(LocalDateTime.class);
        verify(notificationRepository).markLockedRead(eq(firstBatch), readAt.capture());
        verify(notificationRepository).markLockedRead(eq(secondBatch), readAt.capture());
        assertThat(readAt.getAllValues()).doesNotContainNull().containsOnly(readAt.getValue());
    }

    @Test
    void markAllAdvancesPastABatchAlreadyChangedWhileWaitingForLocks() {
        List<Long> first = LongStream.rangeClosed(1, BATCH).boxed().toList();
        List<Long> last = List.of(BATCH + 1L);
        when(notificationRepository.findIdsByUserIdAfter(eq(USER_ID), eq(NotificationStatus.UNREAD), eq(0L), any()))
                .thenReturn(first);
        when(notificationRepository.lockIdsInOrder(first, NotificationStatus.UNREAD)).thenReturn(List.of());
        when(notificationRepository.findIdsByUserIdAfter(eq(USER_ID), eq(NotificationStatus.UNREAD), eq((long) BATCH), any()))
                .thenReturn(last);
        when(notificationRepository.lockIdsInOrder(last, NotificationStatus.UNREAD)).thenReturn(last);

        assertThat(service.markAllAsRead(learner)).isEqualTo(last);
        verify(notificationRepository).markLockedRead(eq(last), any());
        verify(notificationRepository, never()).markLockedRead(eq(first), any());
    }

    @Test
    void markAllAsReadWithNothingUnreadReturnsNoIds() {
        when(notificationRepository.findIdsByUserIdAfter(eq(USER_ID), eq(NotificationStatus.UNREAD), eq(0L), any())).thenReturn(List.of());

        assertThat(service.markAllAsRead(learner)).isEmpty();
        verify(notificationRepository, never()).lockIdsInOrder(any(), any());
        verify(notificationRepository, never()).markLockedRead(any(), any());
    }

    /** The Undo marks the user's own read notifications unread again; it never reaches another user's. */
    @Test
    void markUnreadOnlyTouchesTheCallersReadNotifications() {
        List<Long> requested = List.of(5L, 6L, 999L);
        List<Long> ownedRead = List.of(5L);
        when(notificationRepository.findIdsByUserIdAndStatusIn(USER_ID, NotificationStatus.READ, requested))
                .thenReturn(ownedRead);
        when(notificationRepository.lockIdsInOrder(ownedRead, NotificationStatus.READ)).thenReturn(ownedRead);

        List<Long> restored = service.markUnread(learner, requested);

        assertThat(restored).containsExactly(5L);
        verify(notificationRepository).lockIdsInOrder(ownedRead, NotificationStatus.READ);
        verify(notificationRepository).markLockedUnread(eq(ownedRead), any(LocalDateTime.class));
    }

    @Test
    void markUnreadOfNothingChangesNothing() {
        assertThat(service.markUnread(learner, List.of())).isEmpty();
        verifyNoInteractions(notificationRepository);
    }

    @Test
    void markUnreadRefusesMoreIdsThanOnePageOfUndo() {
        List<Long> ids = LongStream.rangeClosed(1, 1001).boxed().toList();

        assertHttpError(() -> service.markUnread(learner, ids), 400, "Too many notifications to mark as unread at once.");
    }

    @Test
    void unreadCountIsTheUsersUnreadNotifications() {
        when(notificationRepository.countUnread(USER_ID)).thenReturn(4L);

        assertThat(service.getUnreadCount(learner).unreadCount()).isEqualTo(4L);
    }

    private static List<User> activeLearners(List<Long> ids) {
        return ids.stream().map(id -> user(id, RoleName.STUDENT, true)).toList();
    }

    private static User user(long id, RoleName roleName, boolean active) {
        User user = userWithRoles(id, roleName);
        user.setEmail("user" + id + "@example.com");
        user.setPasswordHash("hash");
        user.setDisplayName("User " + id);
        user.setActive(active);
        return user;
    }
}
