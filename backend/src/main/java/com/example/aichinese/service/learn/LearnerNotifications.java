package com.example.aichinese.service.learn;

import java.util.Locale;

import org.springframework.stereotype.Component;

import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.ClassEnrolmentRepository;
import com.example.aichinese.repository.PointsTransactionRepository;
import com.example.aichinese.service.NotificationService;

import lombok.RequiredArgsConstructor;

/**
 * The learners' in-app notifications (S3.09): a rank reached, a new Practice set, an updated class lesson, the evening
 * daily-goal reminder and the weekly Revision reminder ({@link LearnerReminderJobs} sends the last two). Each is written
 * after the caller's transaction commits and never fails it ({@link NotificationService#safeCreateNotification}); the
 * texts are stored in English and translated by the notifications catalogue (serverMessageRows/notifications.ts).
 */
@Component
@RequiredArgsConstructor
public class LearnerNotifications {

    /** "New in Practice" goes to the learners who earned XP in this many days, today included. */
    private static final int ACTIVE_DAYS = 30;
    /** Allow half a minute for each item on the Revision list. */
    private static final int MISTAKES_PER_MINUTE = 2;
    private static final String RANK_TARGET = "RANK";
    private static final String LESSON_TARGET = "LESSON";
    private static final String PROGRESS_PATH = "/student/progress";
    private static final String HOME_PATH = "/student/home";
    private static final String REVISION_PATH = "/student/practice/revision";

    private final NotificationService notificationService;
    private final PointsTransactionRepository pointsTransactionRepository;
    private final ClassEnrolmentRepository enrolmentRepository;
    private final LearnClock clock;

    /** "You reached Rank 3": the learner's XP passed the threshold of {@code rank}. Opens Progress. */
    public static Notification rankReachedDraft(int rank) {
        return NotificationService.draft(NotificationType.RANK_REACHED,
                "You reached Rank " + rank,
                "You're now Rank " + rank + " · " + rankTitle(rank) + ". Rank " + (rank + 1) + " is next.",
                RANK_TARGET, (long) rank, PROGRESS_PATH);
    }

    public static Notification newPracticeSetDraft(PracticeType type, Long setId, String setTitle) {
        String activity = type.name().toLowerCase(Locale.ROOT);
        String path = "/student/practice/" + activity.replace('_', '-') + "?set=" + setId;
        String message = "A new " + activity.replace("_", " & ") + " set is ready: “" + setTitle + "”.";
        return NotificationService.draft(NotificationType.NEW_PRACTICE_SET, "New in Practice", message,
                type.referenceType(), setId, path);
    }

    public static Notification lessonUpdatedDraft(Long classId, String classTitle, Long lessonId, String lessonTitle) {
        String path = "/student/classes/" + classId + "/lessons/" + lessonId;
        String message = "“" + lessonTitle + "” in " + classTitle + " was updated with new content.";
        return NotificationService.draft(NotificationType.LESSON_UPDATED, "Lesson updated", message,
                LESSON_TARGET, lessonId, path);
    }

    public static Notification lessonAddedDraft(Long classId, String classTitle, Long lessonId, String lessonTitle) {
        String path = "/student/classes/" + classId + "/lessons/" + lessonId;
        String message = "“" + lessonTitle + "” was added to " + classTitle + ".";
        return NotificationService.draft(NotificationType.LESSON_UPDATED, "New lesson", message,
                LESSON_TARGET, lessonId, path);
    }

    public static Notification dailyGoalReminderDraft(long xpToGo) {
        return NotificationService.draft(NotificationType.DAILY_GOAL_REMINDER,
                "Daily goal reminder",
                "You're " + xpToGo + " XP away from your daily goal.",
                null, null, HOME_PATH);
    }

    public static Notification mistakesToReviewDraft(long waiting) {
        long minutes = Math.ceilDiv(waiting, MISTAKES_PER_MINUTE);
        return NotificationService.draft(NotificationType.MISTAKES_TO_REVIEW,
                "Revision reminder",
                "You have " + waiting + " items to review. Allow about " + minutes + " minutes.",
                null, null, REVISION_PATH);
    }

    /** The day's goal is reached: a reminder of it still unread is no longer true. */
    public void dailyGoalReached(User learner) {
        notificationService.safeWithdrawReminder(learner.getId(), NotificationType.DAILY_GOAL_REMINDER);
    }

    /** Nothing is left to review: a reminder of it still unread is no longer true. It is sent once a week, so it stays until then. */
    public void revisionListCleared(User learner) {
        notificationService.safeWithdrawReminder(learner.getId(), NotificationType.MISTAKES_TO_REVIEW);
    }

    /** "You reached Rank 3": the learner's XP passed the threshold of {@code rank}. Opens Progress. */
    public void rankReached(User learner, int rank) {
        notificationService.safeCreateNotification(learner, rankReachedDraft(rank));
    }

    /**
     * "New in Practice", once per set (publishing it again after an unpublish says nothing new, unless the first time
     * was a slip, see {@link #newPracticeSetUndone}, and then only to those who have not read of it): to the learners
     * who earned XP in the last {@value #ACTIVE_DAYS} days, today included. Opens the set on its Practice tab.
     */
    public void newPracticeSet(PracticeType type, PracticeActivityContent set) {
        Long setId = set.getId();
        String setTitle = set.getTitle();
        var activeSince = clock.startOf(clock.today().minusDays(ACTIVE_DAYS - 1L));
        notificationService.safeCreateNotifications(
                (afterId, slice) -> pointsTransactionRepository.findActiveLearnerIdsSinceAfter(
                        activeSince, type.referenceType(), setId, afterId, slice),
                () -> newPracticeSetDraft(type, setId, setTitle),
                type.referenceType() + ":" + setId);
    }

    /** The set was published by mistake and is a draft again: learners who have not read of it yet need not. */
    public void newPracticeSetUndone(PracticeType type, Long setId) {
        notificationService.withdrawUnread(type.referenceType(), setId);
    }

    /** "New lesson": an admin published a lesson in a class that was already live; the learners who joined it are told. */
    public void lessonAdded(Long classId, String classTitle, Long lessonId, String lessonTitle) {
        notificationService.safeCreateNotifications(
                (afterId, slice) -> enrolmentRepository.findActiveLearnerIdsOfClassAfter(classId, afterId, slice),
                () -> lessonAddedDraft(classId, classTitle, lessonId, lessonTitle),
                LESSON_TARGET + ":" + lessonId);
    }

    /** "Lesson updated": an admin published changes to a lesson; the learners who joined its class are told. */
    public void lessonUpdated(Long classId, String classTitle, Long lessonId, String lessonTitle) {
        notificationService.safeCreateNotifications(
                (afterId, slice) -> enrolmentRepository.findActiveLearnerIdsOfClassAfter(classId, afterId, slice),
                () -> lessonUpdatedDraft(classId, classTitle, lessonId, lessonTitle),
                LESSON_TARGET + ":" + lessonId);
    }

    /** The rank titles of Progress and the sidebar ("Rank 3 · Regular"); the champion title starts at Rank 5. */
    private static String rankTitle(int rank) {
        return switch (Math.max(1, rank)) {
            case 1 -> "Starter";
            case 2 -> "Explorer";
            case 3 -> "Regular";
            case 4 -> "Committed";
            default -> "Spark Champion";
        };
    }
}
