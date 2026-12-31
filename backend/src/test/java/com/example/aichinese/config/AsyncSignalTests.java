package com.example.aichinese.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import com.example.aichinese.observability.Signals;
import com.example.aichinese.service.RequestIdScope;
import com.example.aichinese.util.RequestIdHolder;

class AsyncSignalTests {

    @Test
    void saturationRunsOnCallerAndRestoresOnlyTheRequestId() throws Exception {
        var pool = new AsyncConfig().applicationTaskExecutor();
        pool.setCorePoolSize(1);
        pool.setMaxPoolSize(1);
        pool.setQueueCapacity(1);
        pool.initialize();
        var entered = new CountDownLatch(1);
        var unblock = new CountDownLatch(1);
        var actual = new AtomicReference<Thread>();
        String previous = RequestIdHolder.get();
        long before = Signals.count("async_queue", "rejected");
        long queued = Signals.count("async_queue", "ok");
        long finished = Signals.count("async_task", "ok");
        try (var scope = new RequestIdScope("qa-submission")) {
            var first = pool.submit(() -> {
                entered.countDown();
                if (!unblock.await(10, TimeUnit.SECONDS)) throw new IllegalStateException();
                String id = RequestIdHolder.get();
                RequestIdHolder.bind("qa-worker-only");
                return id;
            });
            assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
            try (var cleared = new RequestIdScope(null)) {
                var second = pool.submit(() -> { return RequestIdHolder.get(); });
                try (var nested = new RequestIdScope("qa-inline")) {
                    pool.execute(() -> {
                        actual.set(Thread.currentThread());
                        assertThat(RequestIdHolder.get()).isEqualTo("qa-inline");
                        RequestIdHolder.unbind();
                    });
                    assertThat(actual.get()).isSameAs(Thread.currentThread());
                    assertThat(RequestIdHolder.get()).isEqualTo("qa-inline");
                }
                unblock.countDown();
                assertThat(first.get(5, TimeUnit.SECONDS)).isEqualTo("qa-submission");
                assertThat(second.get(5, TimeUnit.SECONDS)).isNull();
            }
        } finally {
            unblock.countDown();
            pool.shutdown();
        }
        assertThat(RequestIdHolder.get()).isEqualTo(previous);
        assertThat(Signals.count("async_queue", "rejected")).isEqualTo(before + 1);
        assertThat(Signals.count("async_queue", "ok")).isEqualTo(queued + 2);
        assertThat(Signals.count("async_task", "ok")).isEqualTo(finished + 3);
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void countsFutureAndHandledVoidFailuresOnceWithoutLeakingArguments(CapturedOutput output) throws Exception {
        AsyncConfig config = new AsyncConfig();
        var pool = config.applicationTaskExecutor();
        var method = Runnable.class.getMethod("run");
        long errors = Signals.count("async_task", "error");
        pool.initialize();
        try {
            pool.execute(() -> config.getAsyncUncaughtExceptionHandler().handleUncaughtException(
                    new IllegalStateException("qa-private-payload"), method, "qa-private-argument"));
            pool.submit((Runnable) () -> { throw new IllegalArgumentException("qa-future-detail"); });
        } finally {
            pool.shutdown();
        }
        assertThat(Signals.count("async_task", "error")).isEqualTo(errors + 2);
        assertThat(output).contains("IllegalStateException").doesNotContain(
                "qa-private-payload", "qa-private-argument", "qa-future-detail");
    }
}
