package com.example.aichinese.learn;

import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.ScheduledJobRunner;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.service.learn.LearnerNotifications;
import com.example.aichinese.service.learn.LearnerReminderJobs;
import com.example.aichinese.service.learn.PracticeCatalog;
import com.example.aichinese.support.ApiIntegrationTest;

/**
 * The learners' scheduled reminders, run with a fixed clock on the platform's day (Asia/Singapore in the tests): the
 * evening daily-goal reminder and the weekly mistakes reminder, each once per period.
 */
class LearnerReminderJobsIntegrationTests extends ApiIntegrationTest {

    private static final ZoneId PLATFORM_ZONE = ZoneId.of("Asia/Singapore");

    @Autowired
    private LearnerReminderJobs jobs;

    @Autowired
    private LearnClock clock;

    @Autowired
    private ScheduledJobRunner runner;

    @Autowired
    private NotificationService notifications;

    @BeforeEach
    @AfterEach
    void forgetTheLastRuns() {
        for (String key : List.of(LearnerReminderJobs.DAILY_GOAL_LAST_RUN_KEY, LearnerReminderJobs.MISTAKES_LAST_RUN_KEY)) {
            jdbc.update("delete from system_settings where setting_key = ?", key);
        }
    }

    @Test
    void theEveningReminderTellsALearnerWithAPlanHowMuchXpIsLeftOnceADay() throws Exception {
        String email = uniqueEmail("reminder-plan");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        String withoutPlan = uniqueEmail("reminder-no-plan");
        String otherToken = api.registerStudent(withoutPlan);
        // 10 XP each today, of the default 20 XP goal.
        reviewCards(token);
        reviewCards(otherToken);

        String raisedEmail = uniqueEmail("reminder-raised");
        String raised = api.registerStudent(raisedEmail);
        api.startTravelPlan(raised);
        reviewCards(raised);
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", raised, Map.of("dailyGoalXp", 10)))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", raised, Map.of("dailyGoalXp", 30)))
                .andExpect(status().isOk());

        LocalDate today = clock.today();
        assertThat(jobs.remindDailyGoalIfDue(at(today, LocalTime.of(15, 0)))).isZero();
        assertThat(jobs.remindDailyGoalIfDue(at(today, LocalTime.of(19, 30)))).isPositive();

        assertThat(of(email, NotificationType.DAILY_GOAL_REMINDER)).singleElement().satisfies(reminder -> {
            assertThat(reminder.getTitle()).isEqualTo("Daily goal reminder");
            assertThat(reminder.getMessage()).isEqualTo("You're 10 XP away from your daily goal.");
            assertThat(reminder.getTargetPath()).isEqualTo("/student/home");
        });
        assertThat(of(withoutPlan, NotificationType.DAILY_GOAL_REMINDER)).isEmpty();
        assertThat(of(raisedEmail, NotificationType.DAILY_GOAL_REMINDER)).singleElement()
                .satisfies(reminder -> assertThat(reminder.getMessage()).isEqualTo("You're 15 XP away from your daily goal."));
        // Once a day, whatever the restarts.
        assertThat(jobs.remindDailyGoalIfDue(at(today, LocalTime.of(21, 0)))).isZero();
        assertThat(of(email, NotificationType.DAILY_GOAL_REMINDER)).hasSize(1);

        // The next evening's reminder takes the place of an unread one, and reaching the goal takes it away.
        jdbc.update("update points_transactions set created_at = created_at - interval 1 day where student_id = ?",
                studentProfile(raisedEmail).getId());
        forgetTheLastRuns();
        assertThat(jobs.remindDailyGoalIfDue(at(today, LocalTime.of(19, 30)))).isPositive();
        assertThat(of(raisedEmail, NotificationType.DAILY_GOAL_REMINDER)).singleElement()
                .satisfies(reminder -> assertThat(reminder.getMessage()).isEqualTo("You're 30 XP away from your daily goal."));
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 10)))
                .andExpect(status().isOk());
        assertThat(of(email, NotificationType.DAILY_GOAL_REMINDER)).isEmpty();

        // The day's bonus is paid now. A goal raised after it is reminded of, and reaching that one takes it away too.
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 20)))
                .andExpect(status().isOk());
        forgetTheLastRuns();
        assertThat(jobs.remindDailyGoalIfDue(at(today, LocalTime.of(19, 30)))).isPositive();
        assertThat(of(email, NotificationType.DAILY_GOAL_REMINDER)).singleElement()
                .satisfies(reminder -> assertThat(reminder.getMessage()).isEqualTo("You're 5 XP away from your daily goal."));
        mockMvc.perform(api.jsonPut("/api/v1/students/daily-goal", token, Map.of("dailyGoalXp", 10)))
                .andExpect(status().isOk());
        assertThat(of(email, NotificationType.DAILY_GOAL_REMINDER)).isEmpty();
    }

    @Test
    void theWeeklyReminderGoesToLearnersWithFiveMistakesOrMoreOnceAWeek() throws Exception {
        String email = uniqueEmail("reminder-mistakes");
        String token = api.registerStudent(email);
        String fewEmail = uniqueEmail("reminder-few-mistakes");
        String fewToken = api.registerStudent(fewEmail);
        PracticeActivityContent set = practiceSet(PracticeType.LISTENING, "At the Café");
        List<PracticeCatalog.Item> items = practiceCatalog.content(set).items();
        for (PracticeCatalog.Item item : items) {
            answerWrong(token, set, item);
        }
        answerWrong(fewToken, set, items.get(0));

        LocalDate monday = clock.today().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        assertThat(jobs.remindMistakesIfDue(at(monday, LocalTime.of(9, 0)))).isZero();
        assertThat(jobs.remindMistakesIfDue(at(monday, LocalTime.of(10, 30)))).isPositive();

        assertThat(of(email, NotificationType.MISTAKES_TO_REVIEW)).singleElement().satisfies(reminder -> {
            assertThat(reminder.getTitle()).isEqualTo("Revision reminder");
            assertThat(reminder.getMessage())
                    .isEqualTo("You have 5 items to review. Allow about 3 minutes.");
            assertThat(reminder.getTargetPath()).isEqualTo("/student/practice/revision");
        });
        assertThat(of(fewEmail, NotificationType.MISTAKES_TO_REVIEW)).isEmpty();
        // Once a week: later the same week nothing more, the next Monday again, in place of the unread one.
        assertThat(jobs.remindMistakesIfDue(at(monday.plusDays(2), LocalTime.NOON))).isZero();
        assertThat(jobs.remindMistakesIfDue(at(monday.plusWeeks(1), LocalTime.of(10, 30)))).isPositive();
        assertThat(of(email, NotificationType.MISTAKES_TO_REVIEW)).hasSize(1);
        jdbc.update("update notifications set notification_status = 'READ', read_at = now(6) where user_id = ?",
                user(email).getId());
        assertThat(jobs.remindMistakesIfDue(at(monday.plusWeeks(2), LocalTime.of(10, 30)))).isPositive();
        assertThat(of(email, NotificationType.MISTAKES_TO_REVIEW)).hasSize(2);
        // It is true while something is left to review: one wrong answer keeps it, an empty list withdraws it.
        List<Map<String, Object>> right = jdbc.query("select id, answer from learning_mistakes where student_id = ?",
                (row, number) -> Map.<String, Object>of("questionId", row.getLong("id"), "answer", row.getString("answer")),
                studentProfile(email).getId());
        assertThat(right).hasSize(5);
        completeReview(token, List.of(Map.of("questionId", right.getFirst().get("questionId"), "answer", "still wrong")));
        completeReview(token, right.subList(1, 5));
        assertThat(of(email, NotificationType.MISTAKES_TO_REVIEW)).hasSize(2);
        completeReview(token, right.subList(0, 1));
        assertThat(of(email, NotificationType.MISTAKES_TO_REVIEW)).singleElement()
                .satisfies(read -> assertThat(read.getReadAt()).isNotNull());
    }

    private void completeReview(String token, List<Map<String, Object>> answers) throws Exception {
        mockMvc.perform(api.jsonPost("/api/v1/students/mistakes/review/complete", token, Map.of("answers", answers)))
                .andExpect(status().isOk());
    }

    @Test
    void retryAndTwoWorkersCommitEachReminderOnceAfterAnInterruptedPage() throws Exception {
        String firstEmail = uniqueEmail("reminder-first");
        String secondEmail = uniqueEmail("reminder-second");
        api.registerStudent(firstEmail);
        api.registerStudent(secondEmail);
        long first = user(firstEmail).getId();
        long second = user(secondEmail).getId();
        String key = "test_reminder_resume_" + first;
        LocalDate day = clock.today();
        Clock atNoon = at(day, LocalTime.NOON);

        try {
            assertThatThrownBy(() -> runner.runBatches(key, day, atNoon, cursor -> {
                long recipient = cursor == 0 ? first : second;
                int count = notifications.persistReminderBatch(NotificationType.DAILY_GOAL_REMINDER,
                        Map.of(recipient, LearnerNotifications.dailyGoalReminderDraft(10)));
                if (cursor == first) {
                    throw new IllegalStateException("interrupted page");
                }
                return new ScheduledJobRunner.Batch(count, first);
            })).isInstanceOf(IllegalStateException.class).hasMessage("interrupted page");

            assertThat(of(firstEmail, NotificationType.DAILY_GOAL_REMINDER)).hasSize(1);
            assertThat(of(secondEmail, NotificationType.DAILY_GOAL_REMINDER)).isEmpty();
            assertThat(jdbc.queryForObject("select setting_value from system_settings where setting_key = ?", String.class, key))
                    .isEqualTo(day + "/" + first);

            CountDownLatch start = new CountDownLatch(1);
            Callable<Integer> resume = () -> {
                start.await();
                return runner.runBatches(key, day, atNoon, cursor -> {
                    assertThat(cursor).isEqualTo(first);
                    int count = notifications.persistReminderBatch(NotificationType.DAILY_GOAL_REMINDER,
                            Map.of(second, LearnerNotifications.dailyGoalReminderDraft(10)));
                    return new ScheduledJobRunner.Batch(count, null);
                });
            };
            try (var workers = Executors.newFixedThreadPool(2)) {
                var one = workers.submit(resume);
                var two = workers.submit(resume);
                start.countDown();
                assertThat(one.get(15, TimeUnit.SECONDS) + two.get(15, TimeUnit.SECONDS)).isEqualTo(1);
            }
            assertThat(of(firstEmail, NotificationType.DAILY_GOAL_REMINDER)).hasSize(1);
            assertThat(of(secondEmail, NotificationType.DAILY_GOAL_REMINDER)).hasSize(1);
            assertThat(jdbc.queryForObject("select setting_value from system_settings where setting_key = ?", String.class, key))
                    .isEqualTo(day.toString());
        } finally {
            jdbc.update("delete from system_settings where setting_key = ?", key);
        }
    }

    private void reviewCards(String token) throws Exception {
        PracticeActivityContent cards = practiceSet(PracticeType.FLASHCARDS, "Campus Words");
        mockMvc.perform(api.jsonPost("/api/v1/students/practice/flashcards/sets/" + cards.getId() + "/complete", token,
                        Map.of("answers", gotItRatings(cards))))
                .andExpect(status().isOk());
    }

    private void answerWrong(String token, PracticeActivityContent set, PracticeCatalog.Item item) throws Exception {
        mockMvc.perform(api.jsonPost("/api/v1/students/practice/listening/sets/" + set.getId() + "/check", token,
                        Map.of("itemKey", item.key(), "answer", wrongOption(item))))
                .andExpect(status().isOk());
    }

    private List<Notification> of(String email, NotificationType type) {
        return notificationsOf(email).stream().filter(notification -> notification.getNotificationType() == type).toList();
    }

    /** A clock at this time of a platform day. */
    private static Clock at(LocalDate day, LocalTime time) {
        return Clock.fixed(day.atTime(time).atZone(PLATFORM_ZONE).toInstant(), ZoneId.systemDefault());
    }
}
