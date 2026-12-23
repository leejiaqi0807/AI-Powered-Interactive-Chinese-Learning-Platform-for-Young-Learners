package com.example.aichinese.service;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;

import javax.sql.DataSource;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import com.example.aichinese.service.ai.AiAvailabilityService;
import com.example.aichinese.util.ExceptionLogUtils;

import jakarta.annotation.PreDestroy;

/**
 * Database liveness probe with short-TTL result coalescing, bounded connection acquisition time, and deduplicated
 * failure logging so public health-check bursts cannot exhaust HikariCP, stall servlet threads, or flood logs during
 * an outage. The same probe also reads whether an AI text feature is available (its settings live in the database), so
 * that read shares the cache, the coalescing and the time limit; any failure there only makes AI unavailable.
 */
@Component
public class DatabaseHealthProbe implements AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(DatabaseHealthProbe.class);
    private static final int DATABASE_CHECK_TIMEOUT_SECONDS = 2;
    private static final long PROBE_WAIT_TIMEOUT_MILLIS = 3_000L;
    private static final long CACHE_TTL_NANOS = Duration.ofSeconds(3).toNanos();

    private final DataSource dataSource;
    private final BooleanSupplier aiCheck;
    private final LongSupplier nanoClock;
    private final long probeWaitTimeoutMillis;
    // A stalled settings lookup must leave a worker free for the next database check.
    private final ExecutorService probeExecutor = Executors.newFixedThreadPool(2,
            Thread.ofPlatform().daemon().name("health-probe-", 0).factory());
    private final BoundedCheck database = new BoundedCheck();
    private final BoundedCheck settings = new BoundedCheck();

    private Snapshot cached;
    private long expiresAtNanos;

    /** What the public health check reports: the database answers, and an AI text feature is available. */
    public record Snapshot(boolean databaseUp, boolean aiAvailable) {
    }

    private static final Snapshot DOWN = new Snapshot(false, false);

    @Autowired
    public DatabaseHealthProbe(DataSource dataSource, AiAvailabilityService aiAvailability) {
        this(dataSource, aiAvailability::anyTextFeatureAvailable, System::nanoTime, PROBE_WAIT_TIMEOUT_MILLIS);
    }

    DatabaseHealthProbe(DataSource dataSource, BooleanSupplier aiCheck, LongSupplier nanoClock) {
        this(dataSource, aiCheck, nanoClock, PROBE_WAIT_TIMEOUT_MILLIS);
    }

    DatabaseHealthProbe(DataSource dataSource, BooleanSupplier aiCheck, LongSupplier nanoClock,
            long probeWaitTimeoutMillis) {
        this.dataSource = dataSource;
        this.aiCheck = aiCheck;
        this.nanoClock = nanoClock;
        this.probeWaitTimeoutMillis = probeWaitTimeoutMillis;
    }

    @Override
    @PreDestroy
    public void close() {
        probeExecutor.shutdownNow();
    }

    /** The AI settings were saved: the admin page that did it asks at once whether AI answers now. */
    public synchronized void expire() {
        expiresAtNanos = nanoClock.getAsLong();
    }

    /** The cached result when it is fresh, otherwise one bounded probe shared by every concurrent caller. */
    public synchronized Snapshot check() {
        if (cached != null && expiresAtNanos - nanoClock.getAsLong() > 0) {
            return cached;
        }
        Snapshot snapshot = probeBounded();
        if (snapshot == null) {
            return DOWN;
        }
        cached = snapshot;
        expiresAtNanos = nanoClock.getAsLong() + CACHE_TTL_NANOS;
        return snapshot;
    }

    /** Returns {@code null} when the caller thread was interrupted so an interrupted request never poisons the cache. */
    private Snapshot probeBounded() {
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(probeWaitTimeoutMillis);
        try {
            if (!database.run(this::probeDatabase, deadline)) {
                return recordFailure("Health check database probe returned invalid connection.");
            }
            // The connection is back in the pool. The optional settings read gets only the remaining time.
            return new Snapshot(true, aiAvailable(deadline));
        } catch (TimeoutException timedOut) {
            return recordFailure("Health check database probe timed out after " + probeWaitTimeoutMillis + " ms.");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return null;
        } catch (ExecutionException | RuntimeException unavailable) {
            Throwable cause = unavailable instanceof ExecutionException ? unavailable.getCause() : unavailable;
            return recordFailure("Health check database probe failed: " + ExceptionLogUtils.safeSummary(cause));
        }
    }

    private Snapshot recordFailure(String warning) {
        if (cached == null || cached.databaseUp()) {
            log.warn(warning);
        }
        return DOWN;
    }

    private boolean probeDatabase() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            return connection.isValid(DATABASE_CHECK_TIMEOUT_SECONDS);
        }
    }

    /** A failed or timed-out settings read only makes AI unavailable. */
    private boolean aiAvailable(long deadline) throws InterruptedException {
        try {
            return settings.run(aiCheck::getAsBoolean, deadline);
        } catch (ExecutionException | TimeoutException | RuntimeException unreadable) {
            log.debug("Health check could not read the AI settings: {}", ExceptionLogUtils.safeSummary(unreadable));
            return false;
        }
    }

    /** Called under check()'s monitor. Never queue another task behind one that ignored interruption. */
    private final class BoundedCheck {
        private Future<?> worker;

        boolean run(Callable<Boolean> check, long deadline)
                throws InterruptedException, ExecutionException, TimeoutException {
            if ((worker != null && !worker.isDone()) || deadline - System.nanoTime() <= 0) {
                throw new TimeoutException();
            }
            // Cancel the inner task to interrupt JDBC. The outer future tracks when run() really exits.
            FutureTask<Boolean> task = new FutureTask<>(check);
            worker = probeExecutor.submit(task);
            try {
                worker.get(deadline - System.nanoTime(), TimeUnit.NANOSECONDS);
                return task.get();
            } catch (TimeoutException | InterruptedException stopped) {
                task.cancel(true);
                throw stopped;
            }
        }
    }
}
