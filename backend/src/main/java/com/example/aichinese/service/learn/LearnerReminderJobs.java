package com.example.aichinese.service.learn;

import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.temporal.TemporalAdjusters;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.observability.Signals;
import com.example.aichinese.repository.LearningMistakeRepository;
import com.example.aichinese.repository.StudentProfileRepository;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.ScheduledJobRunner;
import com.example.aichinese.util.ExceptionLogUtils;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * The learners' scheduled reminders (APP_SCHEDULING_ENABLED), on the platform's clock (APP_DEFAULT_TIME_ZONE):
 * <ul>
 *   <li>the daily-goal reminder, once a day from 19:00: learners with a plan who earned XP in the last 7 days and have
 *       not reached today's goal hear how much XP is still missing;</li>
 *   <li>the mistakes reminder, once a week from Monday 10:00: learners with 5 or more mistakes waiting.</li>
 * </ul>
 * Each committed batch advances a locked cursor alongside its notifications. The final batch marks the period complete.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class LearnerReminderJobs {

    public static final String DAILY_GOAL_LAST_RUN_KEY = "daily_goal_reminder_last_day";
    public static final String MISTAKES_LAST_RUN_KEY = "mistakes_reminder_last_week";
    private static final LocalTime DAILY_GOAL_FROM = LocalTime.of(19, 0);
    private static final LocalTime MISTAKES_FROM = LocalTime.of(10, 0);
    /** Learners who earned XP in this many days get the daily-goal reminder. */
    private static final int ACTIVE_DAYS = 7;
    /** The mistakes reminder waits for this many. */
    private static final long MIN_MISTAKES = 5;
    private static final PageRequest BATCH = PageRequest.of(0, 500);

    private final StudentProfileRepository studentProfileRepository;
    private final LearningMistakeRepository mistakeRepository;
    private final ScheduledJobRunner jobs;
    private final NotificationService notificationService;
    private final LearnClock learnClock;

    /** Every minute while background jobs run (app.scheduling.enabled). */
    @Scheduled(fixedDelay = 1, initialDelay = 1, timeUnit = TimeUnit.MINUTES)
    public void runIfDue() {
        Clock clock = Clock.systemDefaultZone();
        runIsolated("job_goal", () -> remindDailyGoalIfDue(clock));
        runIsolated("job_mistakes", () -> remindMistakesIfDue(clock));
    }

    private static void runIsolated(String jobName, Runnable task) {
        long started = Signals.begin(jobName);
        String outcome = "error";
        try {
            task.run();
            outcome = "ok";
        } catch (Exception exception) {
            outcome = Signals.outcome(exception);
            log.warn("Scheduled {} job failed: {}", jobName, exception.getClass().getSimpleName());
            ExceptionLogUtils.debugOrigin(log, exception);
        } finally {
            Signals.end(jobName, started, outcome);
        }
    }

    /** The day's daily-goal reminders, if due; returns how many learners were reminded. */
    public int remindDailyGoalIfDue(Clock clock) {
        LocalDateTime now = learnClock.dateTimeAt(clock.instant());
        if (now.toLocalTime().isBefore(DAILY_GOAL_FROM)) {
            return 0;
        }
        LocalDate today = now.toLocalDate();
        LocalDateTime activeSince = learnClock.startOf(today.minusDays(ACTIVE_DAYS - 1L));
        LocalDateTime dayStart = learnClock.startOf(today);
        LocalDateTime dayEnd = learnClock.startOf(today.plusDays(1));
        return jobs.runBatches(DAILY_GOAL_LAST_RUN_KEY, today, clock, cursor -> {
            List<Long> candidates = studentProfileRepository.findDailyGoalCandidates(activeSince, dayEnd, cursor, BATCH);
            return dispatchPage(NotificationType.DAILY_GOAL_REMINDER, candidates,
                    ids -> dailyGoalReminders(ids, dayStart, dayEnd));
        });
    }

    private Map<Long, Notification> dailyGoalReminders(List<Long> ids, LocalDateTime dayStart, LocalDateTime dayEnd) {
        Map<Long, Notification> reminders = new HashMap<>();
        for (var goal : studentProfileRepository.findDailyGoalsForReminder(ids, dayStart, dayEnd)) {
            reminders.put(goal.userId(), LearnerNotifications.dailyGoalReminderDraft(goal.remainingXp()));
        }
        return reminders;
    }

    /** The week's mistakes reminders, if due (from Monday 10:00); returns how many learners were reminded. */
    public int remindMistakesIfDue(Clock clock) {
        LocalDateTime now = learnClock.dateTimeAt(clock.instant());
        LocalDate monday = now.toLocalDate().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        if (now.toLocalDate().equals(monday) && now.toLocalTime().isBefore(MISTAKES_FROM)) {
            return 0;
        }
        return jobs.runBatches(MISTAKES_LAST_RUN_KEY, monday, clock, cursor -> {
            List<Long> candidates = mistakeRepository.findLearnersWithWaitingMistakes(MIN_MISTAKES, cursor, BATCH);
            return dispatchPage(NotificationType.MISTAKES_TO_REVIEW, candidates, this::mistakeReminders);
        });
    }

    private Map<Long, Notification> mistakeReminders(List<Long> ids) {
        Map<Long, Notification> reminders = new HashMap<>();
        for (var count : mistakeRepository.countForReminder(ids, MIN_MISTAKES)) {
            reminders.put(count.userId(), LearnerNotifications.mistakesToReviewDraft(count.waiting()));
        }
        return reminders;
    }

    private ScheduledJobRunner.Batch dispatchPage(NotificationType type, List<Long> candidates,
            Function<List<Long>, Map<Long, Notification>> buildReminders) {
        int sent = notificationService.persistReminderBatch(type, candidates, () -> {
            studentProfileRepository.lockForNotifications(candidates);
            return buildReminders.apply(candidates);
        });
        // Even a page where every learner just finished must advance past the original candidates.
        Long next = candidates.size() == BATCH.getPageSize() ? candidates.getLast() : null;
        return new ScheduledJobRunner.Batch(sent, next);
    }
}
