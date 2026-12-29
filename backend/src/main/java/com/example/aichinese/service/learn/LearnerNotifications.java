package com.example.aichinese.service.learn;

import static com.example.aichinese.entity.enums.LearnLessonKind.COUNTED_AS_LESSONS;
import static com.example.aichinese.service.NotificationService.drafts;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.function.Supplier;

import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.ClassEnrolmentRepository;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.LearnUnitRepository;
import com.example.aichinese.repository.LessonRepository;
import com.example.aichinese.repository.LessonRepository.AnnouncementTitles;
import com.example.aichinese.repository.PointsTransactionRepository;
import com.example.aichinese.repository.StudentProfileRepository;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.util.ExceptionLogUtils;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * The learners' in-app notifications: a rank reached, a new unit on the path, a new Practice set, an updated
 * class lesson, the evening daily-goal reminder and the weekly Revision reminder ({@link LearnerReminderJobs} sends the
 * last two). Each is written after the caller's transaction commits and never fails it
 * ({@link NotificationService#safeCreateNotification}); the texts are stored in English and translated by the
 * notifications catalogue (serverMessageRows/notifications.ts).
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class LearnerNotifications {

    /** "New in Practice" goes to the learners who earned XP in this many days, today included. */
    private static final int ACTIVE_DAYS = 30;
    /** Allow half a minute for each item on the Revision list. */
    private static final int MISTAKES_PER_MINUTE = 2;
    private static final String RANK_TARGET = "RANK";
    private static final String UNIT_TARGET = "LEARN_UNIT";
    private static final String LESSON_TARGET = "LESSON";
    private static final String LESSON_ADDED_TITLE = "New lesson";
    private static final String LESSON_UPDATED_TITLE = "Lesson updated";
    private static final String LEARN_PATH = "/student/learn";
    private static final String PROGRESS_PATH = "/student/progress";
    private static final String HOME_PATH = "/student/home";
    private static final String REVISION_PATH = "/student/practice/revision";

    private final NotificationService notificationService;
    private final PointsTransactionRepository pointsTransactionRepository;
    private final LearnLessonCompletionRepository completionRepository;
    private final ClassEnrolmentRepository enrolmentRepository;
    private final LessonRepository lessonRepository;
    private final JdbcClient jdbc;
    private final LearnUnitRepository unitRepository;
    private final StudentProfileRepository studentProfileRepository;
    private final LearnClock clock;

    public static Notification rankReachedDraft(int rank) {
        return NotificationService.draft(NotificationType.RANK_REACHED,
                "You reached Rank " + rank,
                "You're now Rank " + rank + " · " + rankTitle(rank) + ". Rank " + (rank + 1) + " is next.",
                RANK_TARGET, (long) rank, PROGRESS_PATH);
    }

    public static Notification newLearnUnitDraft(Long unitId, int number, String unitTitle) {
        String message = "Unit " + number + " “" + unitTitle + "” was added to your path. Finish it before you go on.";
        return NotificationService.draft(NotificationType.LESSON_UPDATED, "New in Learn", message,
                UNIT_TARGET, unitId, LEARN_PATH);
    }

    public static Notification newPracticeSetDraft(PracticeType type, Long setId, String setTitle) {
        String path = "/student/practice/" + type.slug() + "?set=" + setId;
        String message = "A new " + type.setLabel() + " is ready: “" + setTitle + "”.";
        return NotificationService.draft(NotificationType.NEW_PRACTICE_SET, "New in Practice", message,
                type.referenceType(), setId, path);
    }

    public static Notification lessonUpdatedDraft(Long classId, String classTitle, Long lessonId, String lessonTitle) {
        String path = "/student/classes/" + classId + "/lessons/" + lessonId;
        String message = "“" + lessonTitle + "” in " + classTitle + " was updated with new content.";
        return NotificationService.draft(NotificationType.LESSON_UPDATED, LESSON_UPDATED_TITLE, message,
                LESSON_TARGET, lessonId, path);
    }

    public static Notification lessonAddedDraft(Long classId, String classTitle, Long lessonId, String lessonTitle) {
        String path = "/student/classes/" + classId + "/lessons/" + lessonId;
        String message = "“" + lessonTitle + "” was added to " + classTitle + ".";
        return NotificationService.draft(NotificationType.LESSON_UPDATED, LESSON_ADDED_TITLE, message,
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

    /** A corrected answer key can clear the last waiting item for many learners at once. */
    public void practiceItemsCorrected(Collection<String> itemRefs, LocalDateTime clearedAt) {
        notificationService.withdrawCorrectedReviewReminders(itemRefs, clearedAt);
    }

    /** "You reached Rank 3": the learner's XP passed the threshold of {@code rank}. Opens Progress. */
    public void rankReached(User learner, int rank) {
        notificationService.safeCreateNotification(learner, rankReachedDraft(rank));
    }

    /**
     * "New in Learn": to the learners who are further on, whose next lesson now waits for the unit, and to those who had
     * finished the path. Whoever has finished the unit before, or has read of it, hears nothing; everyone else comes to it
     * in turn. Opens Learn.
     */
    public void newLearnUnit(LearnUnit unit) {
        Long unitId = unit.getId();
        LocalDateTime publishedAt = unit.getUpdatedAt();
        notificationService.safeCreateNotifications(
                (afterId, slice) -> completionRepository.findLearnerIdsPastUnitAfter(
                        unitId, COUNTED_AS_LESSONS, UNIT_TARGET, afterId, slice),
                ids -> {
                    var current = unitRepository.findWithReadLockById(unitId)
                            .filter(row -> row.getPublishStatus() == PublishStatus.PUBLISHED)
                            .filter(row -> publishedAt.equals(row.getUpdatedAt()));
                    if (current.isEmpty()) {
                        return Map.of();
                    }
                    studentProfileRepository.lockForNotifications(ids);
                    var eligible = completionRepository.findLearnersStillPastUnit(unitId, COUNTED_AS_LESSONS, UNIT_TARGET, ids);
                    LearnUnit published = current.get();
                    return drafts(eligible, () -> newLearnUnitDraft(unitId, published.getPosition(), published.getTitle()));
                },
                UNIT_TARGET + ":" + unitId);
    }

    /** The unit is off the path again and holds nobody up: learners who have not read of it yet need not. */
    public void learnUnitWithdrawn(Long unitId) {
        notificationService.withdrawUnread(UNIT_TARGET, unitId);
    }

    /**
     * "New in Practice", once per set (publishing it again after an unpublish says nothing new, unless the first time
     * was a slip, see {@link #practiceSetWithdrawn}, and then only to those who have not read of it): to the learners
     * who earned XP in the last {@value #ACTIVE_DAYS} days, today included. Opens the set on its Practice tab.
     */
    public void newPracticeSet(PracticeType type, Long setId, Supplier<Optional<String>> publishedTitle) {
        var activeSince = clock.startOf(clock.today().minusDays(ACTIVE_DAYS - 1L));
        notificationService.safeCreateNotifications(
                (afterId, slice) -> pointsTransactionRepository.findActiveLearnerIdsSinceAfter(
                        activeSince, type.referenceType(), setId, afterId, slice),
                ids -> publishedTitle.get()
                        .map(title -> drafts(ids, () -> newPracticeSetDraft(type, setId, title)))
                        .orElseGet(Map::of),
                type.referenceType() + ":" + setId);
    }

    /** The set is archived, or a draft again because it went live by mistake: learners who have not read of it yet need not. */
    public void practiceSetWithdrawn(PracticeType type, Long setId) {
        notificationService.withdrawUnread(type.referenceType(), setId);
    }

    /** "New lesson": an admin published a lesson in a class that was already live; the learners who joined it are told. */
    public void lessonAdded(Long classId, Long lessonId) {
        notifyClass(classId, lessonId, everyMember(classId, lessonId, LESSON_ADDED_TITLE),
                titles -> lessonAddedDraft(classId, titles.classTitle(), lessonId, titles.lessonTitle()));
    }

    /**
     * "New lesson" for an archived lesson that is back in a live class: to the learners who had finished every other
     * lesson, whose class is no longer complete. Whoever has finished this one, or was told of it before, hears nothing;
     * everyone else comes to it in turn.
     */
    public void lessonRestored(Long classId, Long lessonId) {
        notifyClass(classId, lessonId,
                (publication, ids) -> enrolmentRepository.lockRestoredLessonRecipients(classId, lessonId, LESSON_ADDED_TITLE,
                        publication.lastEnrolmentId(), ids),
                titles -> lessonAddedDraft(classId, titles.classTitle(), lessonId, titles.lessonTitle()));
    }

    /** "Lesson updated": an admin published changes to a lesson; the learners who joined its class are told. */
    public void lessonUpdated(Long classId, Long lessonId) {
        notifyClass(classId, lessonId, everyMember(classId, lessonId, LESSON_UPDATED_TITLE),
                titles -> lessonUpdatedDraft(classId, titles.classTitle(), lessonId, titles.lessonTitle()));
    }

    /** The last join and the last notice before a lesson was published. */
    private record Publication(long lastEnrolmentId, long lastNoticeId) {
    }

    private BiFunction<Publication, Set<Long>, Set<Long>> everyMember(Long classId, Long lessonId, String title) {
        return (publication, ids) -> enrolmentRepository.lockLessonRecipients(classId, lessonId, title,
                publication.lastEnrolmentId(), publication.lastNoticeId(), ids);
    }

    private void notifyClass(Long classId, Long lessonId, BiFunction<Publication, Set<Long>, Set<Long>> recipients,
            Function<AnnouncementTitles, Notification> draft) {
        // Capture both limits on the publisher's connection while it holds the class and lesson locks.
        // Ids keep the order of joins and notices even if workers' clocks disagree.
        Publication publication;
        try {
            publication = jdbc.sql("""
                    select coalesce(max(id), 0) as last_enrolment_id,
                           (select coalesce(max(id), 0) from notifications) as last_notice_id
                    from class_enrolments
                    """).query(Publication.class).single();
        } catch (DataAccessException exception) {
            log.warn("Notification lookup failed for lesson {}: {}", lessonId, ExceptionLogUtils.safeSummary(exception));
            ExceptionLogUtils.debugOrigin(log, exception);
            return;
        }
        if (publication.lastEnrolmentId() == 0) {
            return;
        }
        notificationService.safeCreateNotifications(
                (afterId, slice) -> enrolmentRepository.findActiveLearnerIdsOfClassAfter(
                        classId, publication.lastEnrolmentId(), afterId, slice),
                ids -> lessonRepository.lockForAnnouncement(classId, lessonId).map(titles -> {
                    var eligible = recipients.apply(publication, ids);
                    return drafts(eligible, () -> draft.apply(titles));
                }).orElseGet(Map::of),
                LESSON_TARGET + ":" + lessonId);
    }

    /** An archived lesson no longer opens: learners who have not read of it yet need not. */
    public void lessonWithdrawn(Long lessonId) {
        notificationService.withdrawUnread(LESSON_TARGET, lessonId);
    }

    /** The learner left the class: what is new in its lessons, still unread, no longer concerns them. */
    public void classLeft(User learner, Long classId) {
        notificationService.withdrawUnreadOfClass(learner.getId(), LESSON_TARGET, classId);
    }

    /** The rank titles of Progress and the sidebar ("Rank 3 · Regular"); the champion title starts at Rank 5. */
    private static String rankTitle(int rank) {
        return switch (rank) {
            case 1 -> "Starter";
            case 2 -> "Explorer";
            case 3 -> "Regular";
            case 4 -> "Committed";
            default -> "Spark Champion";
        };
    }
}
