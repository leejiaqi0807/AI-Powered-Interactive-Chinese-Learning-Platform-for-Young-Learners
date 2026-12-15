package com.example.aichinese.service;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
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
    private final ExecutorService probeExecutor = Executors.newSingleThreadExecutor(
            Thread.ofPlatform().daemon().name("db-health-probe").factory());

    private Snapshot cached;
    private long expiresAtNanos;
    private Future<?> worker;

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
        if (worker != null && !worker.isDone()) {
            return recordFailure("Health check database probe is still stalled waiting for a database connection.");
        }
        // Cancel the inner task to interrupt JDBC. Only the outer future tells us when run() really exits,
        // even if the driver ignores interruption or the task was cancelled before the worker started.
        FutureTask<Snapshot> task = new FutureTask<>(this::probeDatabase);
        try {
            worker = probeExecutor.submit(task);
            worker.get(probeWaitTimeoutMillis, TimeUnit.MILLISECONDS);
            Snapshot snapshot = task.get();
            return snapshot.databaseUp() ? snapshot : recordFailure("Health check database probe returned invalid connection.");
        } catch (TimeoutException timedOut) {
            task.cancel(true);
            return recordFailure("Health check database probe timed out after " + probeWaitTimeoutMillis + " ms.");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            task.cancel(true);
            return null;
        } catch (Exception unavailable) {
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

    private Snapshot probeDatabase() throws SQLException {
        try (Connection connection = dataSource.getConnection()) {
            if (!connection.isValid(DATABASE_CHECK_TIMEOUT_SECONDS)) {
                return DOWN;
            }
        }
        // After the probe's connection is back in the pool: the settings read borrows its own.
        return new Snapshot(true, aiAvailable());
    }

    /** A failed settings read (a transaction that cannot start, a query error) only makes AI unavailable. */
    private boolean aiAvailable() {
        try {
            return aiCheck.getAsBoolean();
        } catch (RuntimeException unreadable) {
            log.debug("Health check could not read the AI settings: {}", ExceptionLogUtils.safeSummary(unreadable));
            return false;
        }
    }
}
