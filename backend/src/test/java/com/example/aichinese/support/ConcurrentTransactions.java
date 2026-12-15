package com.example.aichinese.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.function.Predicate;

import org.aopalliance.intercept.MethodInterceptor;
import org.aopalliance.intercept.MethodInvocation;
import org.springframework.aop.Advisor;
import org.springframework.aop.framework.Advised;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Concurrency test harness: prove row-lock serialization against InnoDB ({@link #withRowLock}), interleave a
 * competing commit after an earlier read ({@link #withEarlierRead}), or pause at a Spring AOP boundary
 * ({@link #withPausedOperation}, {@link #withAfterMethod}).
 */
public final class ConcurrentTransactions {

    private ConcurrentTransactions() {
    }

    public static TransactionTemplate readCommitted(PlatformTransactionManager transactionManager) {
        TransactionTemplate transaction = new TransactionTemplate(transactionManager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        return transaction;
    }

    /** Start the competing request at the first operation's chosen boundary and prove it blocked before continuing. */
    public static <T> T withRowLock(JdbcTemplate jdbc, String table, Consumer<Runnable> first, Callable<T> second)
            throws Exception {
        var waiting = new AtomicReference<Future<T>>();
        var worker = Executors.newSingleThreadExecutor();
        try {
            first.accept(() -> {
                if (waiting.get() == null) {
                    Future<T> request = worker.submit(second);
                    waiting.set(request);
                    awaitRowLock(jdbc, table, request);
                }
            });
            assertThat(waiting.get()).as("the first operation reached its lock boundary").isNotNull();
            return awaitUnwrapped(waiting.get(), 20, TimeUnit.SECONDS);
        } finally {
            shutdownAndAwait(worker);
        }
    }

    public static <T> T withRowLock(JdbcTemplate jdbc, String table, TransactionTemplate transaction,
            Runnable first, Callable<T> second) throws Exception {
        return withRowLock(jdbc, table, pause -> transaction.executeWithoutResult(status -> {
            first.run();
            pause.run();
        }), second);
    }

    /** Wait until the competing operation is actually blocked on the named MySQL table. */
    private static void awaitRowLock(JdbcTemplate jdbc, String table, Future<?> operation) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (!operation.isDone() && System.nanoTime() < deadline) {
            Boolean waiting = jdbc.queryForObject("""
                    select exists(select 1 from performance_schema.data_locks
                                  where object_schema = database() and object_name = ? and lock_status = 'WAITING')
                    """, Boolean.class, table);
            if (Boolean.TRUE.equals(waiting)) {
                return;
            }
            try {
                Thread.sleep(50);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new AssertionError(interrupted);
            }
        }
        if (operation.isDone()) {
            try {
                operation.get();
            } catch (ExecutionException failure) {
                throw new AssertionError("Concurrent request failed before waiting on " + table, failure.getCause());
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new AssertionError(interrupted);
            }
        }
        throw new AssertionError("No concurrent request waited for a row lock on " + table);
    }

    public static void withEarlierRead(PlatformTransactionManager transactionManager,
            Runnable read, Runnable delayedSave, Runnable concurrentSave) throws Exception {
        withPausedOperation(pause -> new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            read.run();
            pause.run();
            delayedSave.run();
        }), concurrentSave);
    }

    /** Pause after the first matching call, even when the transaction invokes the same method again. */
    public static void withAfterMethod(Object bean, String method, Runnable hook, Runnable action) {
        withAfterMethod(bean, method, args -> true, hook, action);
    }

    public static void withAfterMethod(Object bean, String method, Predicate<Object[]> matches,
            Runnable hook, Runnable action) {
        AtomicBoolean fired = new AtomicBoolean();
        withAfterMethod(bean, method, args -> {
            if (matches.test(args) && fired.compareAndSet(false, true)) {
                hook.run();
            }
        }, action);
    }

    /** Observe every matching return on this thread. Install the proxy interceptor only once, before competing calls. */
    public static void withAfterMethod(Object bean, String method, Consumer<Object[]> hook, Runnable action) {
        var callbacks = getOrInstallInterceptor((Advised) bean).callbacks;
        var previous = callbacks.get();
        callbacks.set(invocation -> {
            if (method.equals(invocation.getMethod().getName())) {
                hook.accept(invocation.getArguments());
            }
            if (previous != null) {
                previous.accept(invocation);
            }
        });
        try {
            action.run();
        } finally {
            if (previous == null) {
                callbacks.remove();
            } else {
                callbacks.set(previous);
            }
        }
    }

    private static ThreadLocalAfterMethodInterceptor getOrInstallInterceptor(Advised advised) {
        synchronized (advised) {
            for (Advisor advisor : advised.getAdvisors()) {
                if (advisor.getAdvice() instanceof ThreadLocalAfterMethodInterceptor existing) {
                    return existing;
                }
            }
            ThreadLocalAfterMethodInterceptor installed = new ThreadLocalAfterMethodInterceptor();
            advised.addAdvice(0, installed);
            return installed;
        }
    }

    private static final class ThreadLocalAfterMethodInterceptor implements MethodInterceptor {
        private final ThreadLocal<Consumer<MethodInvocation>> callbacks = new ThreadLocal<>();

        @Override
        public Object invoke(MethodInvocation invocation) throws Throwable {
            Object result = invocation.proceed();
            var callback = callbacks.get();
            if (callback != null) {
                callback.accept(invocation);
            }
            return result;
        }
    }

    /** The first operation chooses its pause boundary, with or without a surrounding transaction. */
    public static void withPausedOperation(Consumer<Runnable> operation, Runnable concurrentSave) throws Exception {
        CompletableFuture<Boolean> reachedPause = new CompletableFuture<>();
        CompletableFuture<Boolean> resume = new CompletableFuture<>();
        var executor = Executors.newSingleThreadExecutor();
        try {
            var delayed = executor.submit(() -> {
                try {
                    operation.accept(() -> {
                        reachedPause.complete(true);
                        awaitResume(resume);
                    });
                } finally {
                    // Wake the test even if the worker failed or returned before reaching its pause.
                    reachedPause.complete(false);
                }
            });
            boolean paused = reachedPause.get(20, TimeUnit.SECONDS);
            if (!paused) {
                try {
                    delayed.get(10, TimeUnit.SECONDS);
                } catch (ExecutionException failure) {
                    throw new AssertionError("The first operation failed before reaching its pause", failure.getCause());
                }
                throw new AssertionError("The first operation returned before reaching its pause");
            }
            concurrentSave.run();
            resume.complete(true);
            awaitUnwrapped(delayed, 10, TimeUnit.SECONDS);
        } finally {
            resume.complete(false);
            executor.shutdown();
            try {
                if (!executor.awaitTermination(5, TimeUnit.SECONDS)) {
                    shutdownAndAwait(executor);
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                shutdownAndAwait(executor);
            }
        }
    }

    private static void awaitResume(CompletableFuture<Boolean> resume) {
        try {
            assertThat(resume.get(20, TimeUnit.SECONDS))
                    .as("the competing request completed before the delayed write").isTrue();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new AssertionError(interrupted);
        } catch (ExecutionException | TimeoutException failure) {
            throw new AssertionError(failure);
        }
    }

    private static <T> T awaitUnwrapped(Future<T> future, long timeout, TimeUnit unit) throws Exception {
        try {
            return future.get(timeout, unit);
        } catch (ExecutionException failure) {
            if (failure.getCause() instanceof Exception cause) {
                throw cause;
            }
            if (failure.getCause() instanceof Error cause) {
                throw cause;
            }
            throw failure;
        }
    }

    private static void shutdownAndAwait(ExecutorService executor) {
        executor.shutdownNow();
        try {
            executor.awaitTermination(5, TimeUnit.SECONDS);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }
}
