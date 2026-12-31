package com.example.aichinese.config;

import java.util.concurrent.Future;
import java.util.concurrent.ThreadPoolExecutor;

import org.springframework.aop.interceptor.AsyncUncaughtExceptionHandler;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.AsyncConfigurer;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

import com.example.aichinese.observability.Signals;
import com.example.aichinese.service.RequestIdScope;
import com.example.aichinese.util.ExceptionLogUtils;
import com.example.aichinese.util.RequestIdHolder;

import lombok.extern.slf4j.Slf4j;

/**
 * Bounded executor for best-effort work that must not extend a user-facing
 * database transaction, such as outbound email delivery.
 */
@Slf4j
@Configuration(proxyBeanMethods = false)
@EnableAsync
public class AsyncConfig implements AsyncConfigurer {

    public static final String APPLICATION_TASK_EXECUTOR = "applicationTaskExecutor";
    private static final ScopedValue<Work> CURRENT = ScopedValue.newInstance();

    /** Also registered under {@code taskExecutor} so unqualified {@code @Async} never falls back to unbounded threads. */
    @Bean(name = { APPLICATION_TASK_EXECUTOR, "taskExecutor" })
    ThreadPoolTaskExecutor applicationTaskExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setThreadNamePrefix("aichinese-async-");
        executor.setCorePoolSize(2);
        executor.setMaxPoolSize(4);
        executor.setQueueCapacity(100);
        executor.setTaskDecorator(Work::new);
        // At saturation, deliver after commit on the caller thread rather than
        // losing security email or surfacing an error after data is committed.
        executor.setRejectedExecutionHandler(new ThreadPoolExecutor.CallerRunsPolicy() {
            @Override
            public void rejectedExecution(Runnable task, ThreadPoolExecutor pool) {
                if (task instanceof Work work) work.dequeue("rejected");
                super.rejectedExecution(task, pool);
            }
        });
        executor.setWaitForTasksToCompleteOnShutdown(true);
        executor.setAwaitTerminationSeconds(15);
        return executor;
    }

    /** The async interceptor can consume exceptions before its Future sees them. Count each task once. */
    private static final class Work implements Runnable {
        private final long queued = Signals.begin("async_queue");
        private final String requestId = RequestIdHolder.get();
        private final Runnable delegate;
        private boolean waiting = true;
        private String result = "ok";

        private Work(Runnable delegate) {
            this.delegate = delegate;
        }

        private void dequeue(String status) {
            if (waiting) {
                waiting = false;
                Signals.end("async_queue", queued, status);
            }
        }

        @Override
        public void run() {
            try (var ignored = new RequestIdScope(requestId)) {
                dequeue("ok");
                long started = Signals.begin("async_task");
                try {
                    ScopedValue.where(CURRENT, this).run(delegate);
                    if (delegate instanceof Future<?> future) {
                        if (future.isCancelled()) result = "cancelled";
                        else if (future.state() == Future.State.FAILED) result = Signals.outcome(future.exceptionNow());
                    }
                } catch (RuntimeException | Error failure) {
                    result = Signals.outcome(failure);
                    throw failure;
                } finally {
                    Signals.end("async_task", started, result);
                }
            }
        }
    }

    @Override
    public AsyncUncaughtExceptionHandler getAsyncUncaughtExceptionHandler() {
        return (exception, method, params) -> {
            if (CURRENT.isBound()) CURRENT.get().result = Signals.outcome(exception);
            log.error("Async task {}.{} failed: {}",
                    method.getDeclaringClass().getSimpleName(),
                    method.getName(),
                    exception.getClass().getSimpleName());
            ExceptionLogUtils.debugOrigin(log, exception);
        };
    }
}
