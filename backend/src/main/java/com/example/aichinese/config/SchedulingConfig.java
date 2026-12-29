package com.example.aichinese.config;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

import com.example.aichinese.util.ExceptionLogUtils;

import lombok.extern.slf4j.Slf4j;

/**
 * Background jobs: the admins' daily summary e-mail (ReviewQueueDigestService), the learners' daily-goal and mistakes
 * reminders (LearnerReminderJobs) and the hourly removal of expired records (ExpiredRecordCleanup). {@code app.scheduling.enabled=false} (APP_SCHEDULING_ENABLED) switches
 * them off; the tests do, and call the jobs with a fixed clock instead.
 */
@Slf4j
@Configuration(proxyBeanMethods = false)
@EnableScheduling
@ConditionalOnProperty(prefix = "app.scheduling", name = "enabled", havingValue = "true", matchIfMissing = true)
public class SchedulingConfig {

    @Bean
    TaskScheduler taskScheduler() {
        ThreadPoolTaskScheduler scheduler = new ThreadPoolTaskScheduler();
        scheduler.setThreadNamePrefix("aichinese-sched-");
        scheduler.setPoolSize(2);
        scheduler.setWaitForTasksToCompleteOnShutdown(true);
        scheduler.setAwaitTerminationSeconds(15);
        scheduler.setErrorHandler(exception -> {
            log.error("Scheduled task failed: {}", ExceptionLogUtils.safeSummary(exception));
            ExceptionLogUtils.debugOrigin(log, exception);
        });
        return scheduler;
    }
}
