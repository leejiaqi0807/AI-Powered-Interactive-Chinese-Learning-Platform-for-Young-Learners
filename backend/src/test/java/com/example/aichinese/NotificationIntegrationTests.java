package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.readCommitted;
import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.MAX_PAGE_SIZE;
import static com.example.aichinese.support.LearningApiTestClient.noStore;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.is;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.dto.ai.CreateAiResponseReportRequest;
import com.example.aichinese.dto.ai.ReviewAiResponseReportRequest;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.support.CreateSupportRequest;
import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.NotificationStatus;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.entity.enums.SupportTopic;
import com.example.aichinese.repository.ClassEnrolmentRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.account.AccountDeletionService;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.ai.AiResponseReportService;
import com.example.aichinese.service.classes.ClassAuthoringService;
import com.example.aichinese.service.classes.LessonEditorService;
import com.example.aichinese.service.classes.StudentClassService;
import com.example.aichinese.service.learn.LearnerNotifications;
import com.example.aichinese.service.support.SupportService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.util.AfterCommit;
import tools.jackson.databind.JsonNode;

/**
 * Notifications against the database. They are written after the commit that caused them, only for those they still
 * concern, and a newer one replaces an unread one about the same record. A user sees, marks and opens only their own,
 * and "Mark all as read" can be undone.
 */
class NotificationIntegrationTests extends ApiIntegrationTest {

    private static final String NOTIFICATIONS = "/api/v1/notifications";

    @Autowired
    private NotificationService notificationService;

    @Autowired
    private AiResponseReportService aiResponseReportService;

    @Autowired
    private SupportService supportService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private PlatformTransactionManager transactions;

    @Test
    void dualRoleInboxKeepsLearnerReceiptsWhenAdminTasksAreWithdrawn() throws Exception {
        String email = uniqueEmail("two-workspaces");
        api.registerStudent(email);
        var admin = principalFor(ADMIN_EMAIL);
        try (var ignored = temporaryAdminRole(user(email).getId())) {
            var learner = principalFor(email);
            var report = aiResponseReportService.createReport(learner, new CreateAiResponseReportRequest(
                    null, null, null, "HINT", "INCORRECT_CONTENT", "Tone looks wrong.", "What is ma?", "Tone 2."), null);
            var ticket = supportService.create(learner, new CreateSupportRequest(
                    SupportTopic.LEARNING, "Audio stopped", "Cannot replay audio.", null), null);
            Long requestId = supportRequestId(ticket.number());
            assertThat(notificationsOf(email)).extracting(Notification::getTargetPath)
                    .containsExactlyInAnyOrder("/admin/ai?report=" + report.id(), "/admin/support?request=" + requestId);

            aiResponseReportService.reviewReport(admin, report.id(), new ReviewAiResponseReportRequest("RESOLVED", "Fixed."));
            supportService.reply(admin, requestId, "Try again.", null, null, null);
            // Closing an answered request withdraws admin tasks again. The unread answer must survive it.
            supportService.solve(admin, requestId, null, null);
            assertThat(notificationsOf(email)).allMatch(n -> n.getNotificationStatus() == NotificationStatus.UNREAD)
                    .extracting(Notification::getTargetPath)
                    .containsExactlyInAnyOrder("/student/ai/ask?report=" + report.id(), "/student/support?request=" + ticket.number());
        }
    }

    @Test
    void undoRestoresOnlyTasksThatStillWaitForTheAdmin() throws Exception {
        var learner = registerLearner("withdraw-tasks").principal();
        var admin = principalFor(ADMIN_EMAIL);
        var report = aiResponseReportService.createReport(learner, new CreateAiResponseReportRequest(
                null, null, null, "HINT", "INCORRECT_CONTENT", "A wrong tone.", "Hello", "Tone 2."), null);
        var ticket = supportService.create(learner, new CreateSupportRequest(
                SupportTopic.LEARNING, "Keyboard", "How do I change it?", null), null);
        Long ticketId = supportRequestId(ticket.number());
        var notices = notificationsOf(ADMIN_EMAIL);
        Long review = firstIdAmong(notices, notificationRepository.findIdsByTarget(
                AiResponseReportService.TARGET_TYPE, List.of(report.id())));
        Long help = firstIdAmong(notices, notificationRepository.findIdsByTarget(
                SupportService.TARGET_TYPE, List.of(ticketId)));
        notificationService.markAsRead(admin, review);
        notificationService.markAsRead(admin, help);

        aiResponseReportService.reviewReport(admin, report.id(), new ReviewAiResponseReportRequest("DISMISSED", "Checked."));
        assertThat(notificationService.markUnread(admin, List.of(review, help))).containsExactly(help);
        notificationService.markAsRead(admin, help);
        supportService.solve(admin, ticketId, null, null);
        assertThat(notificationService.markUnread(admin, List.of(review, help))).isEmpty();
        assertThat(notificationRepository.findAllById(List.of(review, help))).hasSize(2)
                .allMatch(n -> n.getNotificationStatus() == NotificationStatus.READ && n.getReadAt() != null);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void withdrawalAndUndoRecheckTheSameNoticeAfterWaiting(boolean undoFirst) throws Exception {
        var learner = registerLearner("notice-withdrawal").principal();
        String email = learner.getUsername();
        long lessonId = Long.MAX_VALUE - learner.getUserId();
        notificationService.safeCreateNotification(user(email), lessonNotice(lessonId));
        Long id = notificationsOf(email).getFirst().getId();
        notificationService.markAsRead(learner, id);
        Runnable withdraw = () -> readCommitted(transactions).executeWithoutResult(status ->
                notificationService.withdrawUnread("LESSON", lessonId));
        Runnable undo = () -> assertThat(notificationService.markUnread(learner, List.of(id)))
                .isEqualTo(undoFirst ? List.of(id) : List.of());
        if (undoFirst) {
            withPausedOperation(pause -> withAfterMethod(notificationRepository, "findIdsByTarget", pause, withdraw), undo);
            assertThat(notificationsOf(email)).isEmpty();
        } else {
            withPausedOperation(pause -> withAfterMethod(notificationRepository, "findReadIds", pause, undo), withdraw);
            assertThat(notificationsOf(email)).singleElement().satisfies(notice -> {
                assertThat(notice.getNotificationStatus()).isEqualTo(NotificationStatus.READ);
                assertThat(notice.isReadUndoable()).isFalse();
            });
        }
        assertThat(notificationService.markUnread(learner, List.of(id))).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void independentWritesReturnTheConnectionFirstAndFollowTheirOwnCommit(boolean commit) {
        List<String> events = new ArrayList<>();
        var independent = new TransactionTemplate(transactions);
        independent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        new TransactionTemplate(transactions).executeWithoutResult(outer -> {
            Runnable record = () -> {
                assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
                assertThat(TransactionSynchronizationManager.hasResource(jdbc.getDataSource())).isFalse();
                events.add("outer");
            };
            AfterCommit.runDatabaseWork(record);
            independent.executeWithoutResult(inner -> {
                AfterCommit.runDatabaseWork(() -> events.add("inner"));
                assertThat(events).isEmpty();
            });
            assertThat(events).containsExactly("inner");
            AfterCommit.runDatabaseWorkAfterCompletion(() -> {
                assertThat(TransactionSynchronizationManager.hasResource(jdbc.getDataSource())).isFalse();
                events.add("audit");
            });
            AfterCommit.runDatabaseWork(record);
            if (!commit) {
                outer.setRollbackOnly();
            }
        });
        AfterCommit.runDatabaseWork(() -> events.add("outside"));
        if (commit) {
            assertThat(events).containsExactly("inner", "outer", "audit", "outer", "outside");
        } else {
            assertThat(events).containsExactly("inner", "audit", "outside");
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aFailedCallbackDoesNotSkipTheNextWriteOrInterruptTheOuterTransaction(boolean commit) {
        List<String> events = new ArrayList<>();
        var independent = new TransactionTemplate(transactions);
        independent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        new TransactionTemplate(transactions).executeWithoutResult(outer -> {
            AfterCommit.runDatabaseWork(() -> events.add("outer"));
            independent.executeWithoutResult(inner -> {
                AfterCommit.runDatabaseWorkAfterCompletion(() -> {
                    throw new IllegalStateException("Failed side effect");
                });
                AfterCommit.runDatabaseWorkAfterCompletion(() -> events.add("audit"));
                if (!commit) {
                    inner.setRollbackOnly();
                }
            });
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
            assertThat(events).containsExactly("audit");
        });
        assertThat(events).containsExactly("audit", "outer");
    }

    @Test
    void initialAdminRecipientsIncludeOnlyActiveAccountsWithTheRole() throws Exception {
        String email = uniqueEmail("notice-recipient");
        api.registerStudentAccount(email);
        Long userId = user(email).getId();
        assertThat(userRepository.findActiveIdsByRoleName(RoleName.ADMIN)).doesNotContain(userId);

        try (var ignored = temporaryAdminRole(userId)) {
            assertThat(userRepository.findActiveIdsByRoleName(RoleName.ADMIN)).containsOnlyOnce(userId);

            jdbc.update("update users set active = false where id = ?", userId);
            assertThat(userRepository.findActiveIdsByRoleName(RoleName.ADMIN)).doesNotContain(userId);
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void broadcastRecipientsAreLookedUpOnlyAfterCommit(boolean commit) throws Exception {
        String email = uniqueEmail("notice-broadcast");
        api.registerStudentAccount(email);
        Long userId = user(email).getId();
        var lookedUp = new AtomicBoolean();
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            notificationService.safeCreateNotifications((afterId, slice) -> {
                lookedUp.set(true);
                return afterId < userId ? List.of(userId) : List.of();
            }, ids -> NotificationService.drafts(ids, () -> lessonNotice(42L)), "LESSON:42");
            assertThat(lookedUp).isFalse();
            if (!commit) {
                status.setRollbackOnly();
            }
        });
        assertThat(lookedUp.get()).isEqualTo(commit);
        assertThat(notificationsOf(email)).hasSize(commit ? 1 : 0);
    }

    @ParameterizedTest
    @CsvSource({"archive, before", "archive, during", "leave, before", "leave, during",
            "rejoin, before", "clock change, before"})
    void aLessonNoticeStillRequiresAnOpenLessonAndMembership(String action, String timing,
            @Autowired LearnerNotifications notices, @Autowired ClassEnrolmentRepository enrolments,
            @Autowired LessonEditorService lessons, @Autowired StudentClassService classes) throws Exception {
        var course = api.publishedClass(api.adminToken(), "Delayed notice " + uniqueSuffix());
        String leaving = uniqueEmail("notice-leaving");
        String staying = uniqueEmail("notice-staying");
        api.join(api.registerStudent(leaving), course.classId());
        api.join(api.registerStudent(staying), course.classId());
        boolean skew = action.equals("clock change");
        if (skew) {
            jdbc.update("update class_enrolments set joined_at = now() + interval 1 day where course_package_id = ?",
                    course.classId());
        }
        boolean archive = action.equals("archive");
        var actor = principalFor(archive ? ADMIN_EMAIL : leaving);
        Runnable withdraw = () -> {
            if (archive) {
                lessons.archive(actor, course.lessonId(), null);
            } else {
                classes.leave(actor, course.classId(), null);
                if (action.equals("rejoin") || skew) {
                    classes.join(actor, course.classId(), null);
                    if (skew) {
                        jdbc.update("update class_enrolments set joined_at = now() - interval 1 day where student_id = ?",
                                studentProfile(leaving).getId());
                    }
                }
            }
        };
        Runnable deliver = () -> notices.lessonUpdated(course.classId(), course.lessonId());
        if (timing.equals("before")) {
            withPausedOperation(
                    pause -> withAfterMethod(enrolments, "findActiveLearnerIdsOfClassAfter", pause, deliver), withdraw);
        } else {
            withRowLock(jdbc, archive ? "lessons" : "class_enrolments",
                    pause -> withAfterMethod(enrolments, "lockLessonRecipients", pause, deliver), () -> {
                        withdraw.run();
                        return null;
                    });
        }
        assertThat(notificationsOf(leaving)).isEmpty();
        assertThat(notificationsOf(staying)).hasSize(archive ? 0 : 1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"rename", "draft", "publish", "read"})
    void delayedLessonNewsUsesPublishedTitlesAndNeverReplaysANewerAnnouncement(String change,
            @Autowired ClassEnrolmentRepository enrolments, @Autowired LessonEditorService lessons,
            @Autowired ClassAuthoringService classes) throws Exception {
        String classTitle = "Original class " + uniqueSuffix();
        var course = api.publishedClass(api.adminToken(), classTitle);
        String email = uniqueEmail("notice-edits");
        api.join(api.registerStudent(email), course.classId());
        var admin = principalFor(ADMIN_EMAIL);
        var learner = principalFor(email);
        var phrases = List.of(new ClassRequests.KeyPhrase("你好", "nǐ hǎo", "hello"));
        lessons.saveContent(admin, course.lessonId(), null, new ClassRequests.LessonContent("First edition", null, phrases));
        Runnable publish = () -> lessons.publish(admin, course.lessonId(), null);
        withPausedOperation(
                pause -> withAfterMethod(enrolments, "findActiveLearnerIdsOfClassAfter", pause, publish), () -> {
                    if (change.equals("rename")) {
                        String revision = classes.classPage(course.classId()).detailsRevision();
                        classes.saveDetails(admin, course.classId(),
                                new ClassRequests.ClassDetails("Renamed class", null, null, null), revision, null);
                        return;
                    }
                    lessons.saveContent(admin, course.lessonId(), null,
                            new ClassRequests.LessonContent("Second edition", null, phrases));
                    if (!change.equals("draft")) {
                        publish.run();
                    }
                    if (change.equals("read")) {
                        notificationService.markAllAsRead(learner);
                        // The delivery worker's wall clock can lag behind the publisher's.
                        jdbc.update("update notifications set created_at = now() - interval 1 minute where user_id = ?",
                                learner.getUserId());
                    }
                });
        assertThat(notificationsOf(email)).singleElement().satisfies(notice -> {
            boolean republished = change.equals("publish") || change.equals("read");
            assertThat(notice.getMessage()).contains(republished ? "Second edition" : "First edition",
                    change.equals("rename") ? "Renamed class" : classTitle);
            assertThat(notice.getNotificationStatus())
                    .isEqualTo(change.equals("read") ? NotificationStatus.READ : NotificationStatus.UNREAD);
        });
    }

    /** Two lessons published at the same moment tell the same learners: neither delivery may lock the other one out. */
    @Test
    void noticesAboutTwoRecordsAreDeliveredAtTheSameTime() throws Exception {
        String email = uniqueEmail("notices-at-once");
        api.registerStudentAccount(email);
        User learner = user(email);
        withPausedOperation(
                pause -> withAfterMethod(notificationRepository, "findReplaceableIds", pause,
                        () -> notificationService.safeCreateNotification(learner, lessonNotice(Long.MAX_VALUE))),
                () -> notificationService.safeCreateNotification(learner, lessonNotice(Long.MAX_VALUE - 1)));
        assertThat(notificationsOf(email)).hasSize(2);
    }

    private static Notification lessonNotice(long lessonId) {
        return NotificationService.draft(NotificationType.LESSON_UPDATED, "New lesson", "New material.", "LESSON", lessonId, null);
    }

    /** A lesson edited twice is one thing to look at: the bell counts it once, until the learner has read of it. */
    @Test
    void aRepeatedNoticeReplacesTheUnreadOneAboutTheSameRecord() throws Exception {
        String email = uniqueEmail("notice-repeated");
        String token = api.registerStudent(email);
        User learner = user(email);
        Supplier<Notification> aboutLesson = () -> NotificationService.draft(NotificationType.LESSON_UPDATED,
                "Lesson updated", "New material.", "LESSON", 71L, "/student/classes/7/lessons/71");
        Runnable broadcast = () -> notificationService.safeCreateNotifications(
                (afterId, slice) -> afterId < learner.getId() ? List.of(learner.getId()) : List.of(),
                ids -> NotificationService.drafts(ids, aboutLesson), "LESSON:71");
        broadcast.run();
        broadcast.run();
        notificationService.safeCreateNotification(learner, aboutLesson.get());
        assertThat(notificationsOf(email)).hasSize(1);

        // News about another record, or of another kind, stays beside it.
        notificationService.safeCreateNotification(learner, NotificationService.draft(NotificationType.LESSON_UPDATED,
                "Lesson updated", "New material.", "LESSON", 72L, "/student/classes/7/lessons/72"));
        notificationService.safeCreateNotification(learner, NotificationService.draft(NotificationType.LESSON_UPDATED,
                "New lesson", "It was added.", "LESSON", 71L, "/student/classes/7/lessons/71"));
        assertThat(notificationsOf(email)).hasSize(3);

        // What was read is history: the next edit is news again.
        mockMvc.perform(api.authPatch(NOTIFICATIONS + "/read-all", token)).andExpect(status().isOk());
        broadcast.run();
        assertThat(notificationsOf(email)).hasSize(4);
        mockMvc.perform(api.authGet(NOTIFICATIONS + "/unread-count", token))
                .andExpect(jsonPath("$.data.unreadCount").value(1));
    }

    @Test
    void notificationsSupportOwnershipAndMarking() throws Exception {
        String adminToken = api.adminToken();
        String studentOneEmail = uniqueEmail("notify-student-one");
        String studentOneToken = api.registerStudent(studentOneEmail);
        String studentTwoToken = api.registerStudent(uniqueEmail("notify-student-two"));
        long notificationId = notify(user(studentOneEmail), 1).getFirst();

        mockMvc.perform(api.authGet(NOTIFICATIONS, adminToken))
                .andExpect(status().isOk())
                .andExpect(noStore())
                .andExpect(jsonPath("$.data.items").isArray())
                .andExpect(jsonPath("$.data.size").value(20));
        mockMvc.perform(api.oversizedPageGet(NOTIFICATIONS, adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.size").value(MAX_PAGE_SIZE));

        mockMvc.perform(api.authGet(NOTIFICATIONS + "/unread-count", studentOneToken))
                .andExpect(status().isOk())
                .andExpect(noStore())
                .andExpect(jsonPath("$.data.unreadCount").value(1));
        mockMvc.perform(api.authGet(NOTIFICATIONS, studentOneToken))
                .andExpect(status().isOk())
                .andExpect(noStore())
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.counts.read").value(0))
                .andExpect(jsonPath("$.data.counts.unread").value(1))
                .andExpect(jsonPath("$.data.items[0].targetPath").value("/student/practice"))
                .andExpect(jsonPath("$.data.size").value(20));
        mockMvc.perform(api.oversizedPageGet(NOTIFICATIONS, studentOneToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.size").value(MAX_PAGE_SIZE));

        mockMvc.perform(api.authPatch(NOTIFICATIONS + "/" + notificationId + "/read", studentTwoToken))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.authPatch(NOTIFICATIONS + "/" + notificationId + "/read", studentOneToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("READ"))
                .andExpect(jsonPath("$.data.changed").value(true));
        mockMvc.perform(api.authPatch(NOTIFICATIONS + "/" + notificationId + "/read", studentOneToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(notificationId))
                .andExpect(jsonPath("$.data.status").value("READ"))
                .andExpect(jsonPath("$.data.changed").value(false));
        for (String filter : List.of("READ", "UNREAD", "ALL")) {
            mockMvc.perform(api.authGet(NOTIFICATIONS, studentOneToken).param("status", filter))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalItems").value(filter.equals("UNREAD") ? 0 : 1))
                    .andExpect(jsonPath("$.data.counts.read").value(1))
                    .andExpect(jsonPath("$.data.counts.unread").value(0));
        }
        mockMvc.perform(api.authPatch(NOTIFICATIONS + "/read-all", studentOneToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(0));
        mockMvc.perform(api.authGet(NOTIFICATIONS + "/unread-count", studentOneToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.unreadCount").value(0));
    }

    /**
     * "Mark all as read" answers with the ids it marked, and its Undo marks exactly those unread again; a notification
     * read before stays read, and nobody can mark another user's notifications unread.
     */
    @Test
    void markAllAsReadCanBeUndone() throws Exception {
        String email = uniqueEmail("notify-undo");
        String token = api.registerStudent(email);
        String otherToken = api.registerStudent(uniqueEmail("notify-undo-other"));
        List<Long> ids = notify(user(email), 3);
        mockMvc.perform(api.authPatch(NOTIFICATIONS + "/" + ids.get(0) + "/read", token)).andExpect(status().isOk());

        JsonNode marked = api.okData(api.authPatch(NOTIFICATIONS + "/read-all", token));
        List<Long> markedIds = marked.valueStream().map(JsonNode::asLong).toList();
        assertThat(markedIds).containsExactlyInAnyOrder(ids.get(1), ids.get(2));
        assertThat(notificationsOf(email)).extracting(Notification::getReadAt).doesNotContainNull();

        // Another user's Undo with these ids changes nothing.
        mockMvc.perform(unread(otherToken, Map.of("ids", markedIds)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(0));
        mockMvc.perform(api.authGet(NOTIFICATIONS + "/unread-count", token))
                .andExpect(jsonPath("$.data.unreadCount").value(0));

        // A notice arriving after mark-all is outside its Undo.
        notificationService.safeCreateNotification(user(email),
                NotificationService.draft(NotificationType.SYSTEM, "New arrival", "Sent after mark-all.",
                        null, null, null));
        mockMvc.perform(unread(token, Map.of("ids", markedIds)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Notifications marked as unread."))
                .andExpect(jsonPath("$.data.length()").value(2));
        mockMvc.perform(api.authGet(NOTIFICATIONS + "/unread-count", token))
                .andExpect(jsonPath("$.data.unreadCount").value(3));
        mockMvc.perform(api.authGet(NOTIFICATIONS + "?status=READ", token))
                .andExpect(jsonPath("$.data.totalItems").value(1))
                .andExpect(jsonPath("$.data.items[0].id").value(ids.get(0)));
        assertThat(notificationsOf(email)).filteredOn(notification -> markedIds.contains(notification.getId()))
                .allSatisfy(notification -> assertThat(notification.getReadAt()).isNull());

        // An Undo sent twice, or without ids, changes nothing; a request without the list is refused.
        mockMvc.perform(unread(token, Map.of("ids", markedIds))).andExpect(jsonPath("$.data.length()").value(0));
        mockMvc.perform(unread(token, Map.of("ids", List.of()))).andExpect(jsonPath("$.data.length()").value(0));
        mockMvc.perform(unread(token, Map.of())).andExpect(status().isBadRequest());
    }

    @Test
    void markAndUndoRejectTheSignedOutBrowserButKeepTheOtherSession(@Autowired AuthService auth) throws Exception {
        String email = uniqueEmail("notify-logout");
        api.registerStudentAccount(email);
        var recipient = user(email);
        var first = signedIn(recipient);
        var other = signedIn(recipient);
        List<Long> ids = notify(recipient, 2);
        notificationService.markAsRead(first, ids.getFirst());
        auth.logout(first);

        assertHttpError(() -> notificationService.markAsRead(first, ids.getLast()), 401);
        assertHttpError(() -> notificationService.markAllAsRead(first), 401);
        assertHttpError(() -> notificationService.markUnread(first, ids), 401);
        assertThat(notificationService.markAllAsRead(other)).containsExactly(ids.getLast());
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void overlappingMarksReturnTheChangedIdsOnlyOnce(boolean undo) throws Exception {
        String email = uniqueEmail("notify-overlap");
        api.registerStudentAccount(email);
        User user = user(email);
        var recipient = signedIn(user);
        List<Long> ids = notify(user, 2);
        Supplier<List<Long>> change;
        if (undo) {
            assertThat(notificationService.markAllAsRead(recipient)).containsExactlyElementsOf(ids);
            change = () -> notificationService.markUnread(recipient, ids);
        } else {
            change = () -> notificationService.markAllAsRead(recipient);
        }

        var second = withRowLock(jdbc, "notifications", readCommitted(transactions),
                () -> assertThat(change.get()).containsExactlyElementsOf(ids), change::get);
        assertThat(second).isEmpty();

        assertThat(notificationsOf(email)).hasSize(ids.size()).allSatisfy(notice -> {
            assertThat(notice.getNotificationStatus()).isEqualTo(undo ? NotificationStatus.UNREAD : NotificationStatus.READ);
            assertThat(notice.getReadAt() == null).isEqualTo(undo);
        });
    }

    /**
     * Deleting a learner who triggered an earlier AI-report admin notice and a later support-request admin notice
     * locks all notifications in ascending primary-key order, serializing cleanly with admin bulk read/unread marks.
     */
    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void deletingALearnerWithReportAndSupportNoticesSerializesWithAdminBulkMarks(boolean undo) throws Exception {
        SecurityUserDetails learner = registerLearner("notify-delete-lock-order").principal();
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);

        Long reportId = aiResponseReportService.createReport(learner, new CreateAiResponseReportRequest(
                null, null, null, "HINT", "INCORRECT_CONTENT", "Tone looks wrong.", "What is ma?", "Tone 2."), null).id();
        var createdSupport = supportService.create(learner, new CreateSupportRequest(
                SupportTopic.LEARNING, "Audio button stuck", "Cannot replay audio.", null), null);
        Long requestId = supportRequestId(createdSupport.number());

        List<Long> reportNoticeIds = notificationRepository.findIdsByTarget(
                AiResponseReportService.TARGET_TYPE, List.of(reportId));
        List<Long> supportNoticeIds = notificationRepository.findIdsByTarget(
                SupportService.TARGET_TYPE, List.of(requestId));
        assertThat(reportNoticeIds).isNotEmpty();
        assertThat(supportNoticeIds).isNotEmpty();
        List<Notification> adminNotices = notificationsOf(ADMIN_EMAIL);
        Long adminReportNoticeId = firstIdAmong(adminNotices, reportNoticeIds);
        Long adminSupportNoticeId = firstIdAmong(adminNotices, supportNoticeIds);
        assertThat(adminReportNoticeId).isLessThan(adminSupportNoticeId);

        List<Long> bothAdminNoticeIds = List.of(adminReportNoticeId, adminSupportNoticeId);
        if (undo) {
            notificationService.markAllAsRead(admin);
        }

        List<Long> deletionLockOrder = new ArrayList<>();
        // Thread 1 holds only the lower-ID lock first; once account deletion blocks on notifications, Thread 1 acquires
        // the higher-ID lock via admin bulk marks. An AB-BA lock-order inversion in deletion would deadlock InnoDB here.
        withRowLock(jdbc, "notifications",
                pause -> readCommitted(transactions).executeWithoutResult(status -> {
                    notificationRepository.lockIdsInOrder(List.of(adminReportNoticeId), null);
                    pause.run();
                    if (undo) {
                        notificationService.markUnread(admin, bothAdminNoticeIds);
                    } else {
                        notificationService.markAllAsRead(admin);
                    }
                }),
                () -> {
                    withAfterMethod(notificationRepository, "lockIdsInOrder", args -> {
                        @SuppressWarnings("unchecked")
                        Collection<Long> lockedIds = (Collection<Long>) args[0];
                        deletionLockOrder.addAll(lockedIds);
                    }, () -> accountDeletionService.delete(learner, learner.getUsername()));
                    return null;
                });

        assertThat(deletionLockOrder).isSorted().doesNotHaveDuplicates()
                .containsSubsequence(adminReportNoticeId, adminSupportNoticeId);
        assertThat(notificationRepository.findIdsByTarget(AiResponseReportService.TARGET_TYPE, List.of(reportId)))
                .isEmpty();
        assertThat(notificationRepository.findIdsByTarget(SupportService.TARGET_TYPE, List.of(requestId)))
                .isEmpty();
    }

    @Test
    void eachFilterUsesTheSameAccountTotalsEvenBeyondTheLastPage() throws Exception {
        String email = uniqueEmail("notice-counts");
        String token = api.registerStudent(email);
        var ids = notify(user(email), 3);
        mockMvc.perform(api.authPatch(NOTIFICATIONS + "/" + ids.getFirst() + "/read", token))
                .andExpect(status().isOk());
        var filters = Map.of("READ", 1, "UNREAD", 2, "ALL", 3, "\u00a0read\u202f", 1, "\ufeffall ", 3);
        for (var filter : filters.entrySet()) {
            mockMvc.perform(api.authGet(NOTIFICATIONS, token).param("status", filter.getKey()).param("size", "1"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items.length()").value(1))
                    .andExpect(jsonPath("$.data.totalPages").value(filter.getValue()))
                    .andExpect(jsonPath("$.data.counts.read").value(1))
                    .andExpect(jsonPath("$.data.counts.unread").value(2));
            mockMvc.perform(api.authGet(NOTIFICATIONS, token).param("status", filter.getKey())
                            .param("page", Integer.toString(Integer.MAX_VALUE)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items").isEmpty())
                    .andExpect(jsonPath("$.data.totalItems").value(filter.getValue()))
                    .andExpect(jsonPath("$.data.counts.read").value(1))
                    .andExpect(jsonPath("$.data.counts.unread").value(2));
        }
    }

    @Test
    void notificationsCanBeFilteredByReadState() throws Exception {
        String email = uniqueEmail("notify-filter");
        String learnerToken = api.registerStudent(email);
        notify(user(email), 2);

        mockMvc.perform(api.authGet(NOTIFICATIONS + "?status=UNREAD", learnerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(2))
                .andExpect(jsonPath("$.data.items[*].status").value(everyItem(is("UNREAD"))));
        mockMvc.perform(api.authPatch(NOTIFICATIONS + "/read-all", learnerToken)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(NOTIFICATIONS + "?status=UNREAD", learnerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(0));
        mockMvc.perform(api.authGet(NOTIFICATIONS + "?status=READ", learnerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(2));
        mockMvc.perform(api.authGet(NOTIFICATIONS + "?status=SOMETIMES", learnerToken))
                .andExpect(status().isBadRequest());
    }

    private static Long firstIdAmong(List<Notification> notices, List<Long> ids) {
        return notices.stream().map(Notification::getId).filter(ids::contains).findFirst().orElseThrow();
    }

    private MockHttpServletRequestBuilder unread(String token, Map<String, ?> body) throws Exception {
        return api.authPatch(NOTIFICATIONS + "/unread", token)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(body));
    }

    /** Sends the user {@code count} notifications, as a flow would; returns their ids, oldest first. */
    private List<Long> notify(User user, int count) {
        for (int index = 1; index <= count; index++) {
            notificationService.safeCreateNotification(user,
                    NotificationService.draft(NotificationType.SYSTEM, "Notice " + index, "Something happened.",
                            null, null, "/student/practice"));
        }
        return notificationsOf(user.getEmail()).stream()
                .map(Notification::getId)
                .sorted()
                .toList();
    }
}
