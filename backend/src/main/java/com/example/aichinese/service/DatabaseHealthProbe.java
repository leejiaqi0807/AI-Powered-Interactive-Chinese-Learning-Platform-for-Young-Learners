package com.example.aichinese.service;

import java.sql.Connection;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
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
public class DatabaseHealthProbe {

    private static final Logger log = LoggerFactory.getLogger(DatabaseHealthProbe.class);
    private static final int DATABASE_CHECK_TIMEOUT_SECONDS = 2;
    private static final long PROBE_WAIT_TIMEOUT_MILLIS = 3_000L;
    private static final long CACHE_TTL_NANOS = Duration.ofSeconds(3).toNanos();

    private final DataSource dataSource;
    private final BooleanSupplier aiCheck;
    private final LongSupplier nanoClock;
    private final long probeWaitTimeoutMillis;
    private final ExecutorService probeExecutor = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "db-health-probe");
        thread.setDaemon(true);
        return thread;
    });

    private final Object probeLock = new Object();
    private volatile CachedProbe cachedProbe;
    /** Tracks whether a probe task is queued or still executing JDBC I/O even after cancellation. */
    private final AtomicBoolean probeRunning = new AtomicBoolean(false);
    private boolean hadFailure;

    /** What the public health check reports: the database answers, and an AI text feature is available. */
    public record Snapshot(boolean databaseUp, boolean aiAvailable) {
    }

    private static final Snapshot DOWN = new Snapshot(false, false);

    private record ProbeOutcome(boolean up, boolean aiAvailable, String failureWarning) {
    }

    /** Plain Runnable so the single-threaded executor always runs its outer finally and resets {@link #probeRunning}. */
    private final class ProbeTask implements Runnable {
        final CompletableFuture<ProbeOutcome> outcome = new CompletableFuture<>();
        private final Object cancelLock = new Object();
        private boolean cancelled;
        private Thread worker;

        @Override
        public void run() {
            synchronized (cancelLock) {
                if (cancelled) {
                    probeRunning.set(false);
                    return;
                }
                worker = Thread.currentThread();
            }
            ProbeOutcome result = null;
            Throwable failure = null;
            try {
                result = probeDatabase();
            } catch (Throwable thrown) {
                failure = thrown;
            } finally {
                synchronized (cancelLock) {
                    worker = null;
                }
                // Clear any late interrupt before releasing probeRunning so the next probe starts clean.
                Thread.interrupted();
                probeRunning.set(false);
            }
            if (failure != null) {
                outcome.completeExceptionally(failure);
            } else {
                outcome.complete(result);
            }
        }

        void cancel() {
            synchronized (cancelLock) {
                cancelled = true;
                if (worker != null) {
                    worker.interrupt();
                }
            }
        }
    }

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

    @PreDestroy
    void shutdown() {
        probeExecutor.shutdownNow();
    }

    private record CachedProbe(Snapshot snapshot, long expiresAtNanos) {
        boolean isFresh(long now) {
            return expiresAtNanos - now > 0;
        }
    }

    /** The cached result when it is fresh, otherwise one bounded probe shared by every concurrent caller. */
    public Snapshot check() {
        long now = nanoClock.getAsLong();
        CachedProbe cached = cachedProbe;
        if (cached != null && cached.isFresh(now)) {
            return cached.snapshot();
        }
        synchronized (probeLock) {
            now = nanoClock.getAsLong();
            cached = cachedProbe;
            if (cached != null && cached.isFresh(now)) {
                return cached.snapshot();
            }
            Snapshot snapshot = probeBounded();
            if (snapshot == null) {
                return DOWN;
            }
            cachedProbe = new CachedProbe(snapshot, nanoClock.getAsLong() + CACHE_TTL_NANOS);
            return snapshot;
        }
    }

    /** Returns {@code null} when the caller thread was interrupted so an interrupted request never poisons the cache. */
    private Snapshot probeBounded() {
        if (!probeRunning.compareAndSet(false, true)) {
            return recordFailure("Health check database probe is still stalled waiting for a database connection.");
        }
        ProbeTask task = new ProbeTask();
        boolean submitted = false;
        try {
            probeExecutor.execute(task);
            submitted = true;
        } catch (RuntimeException rejected) {
            return recordFailure("Health check database probe failed: " + ExceptionLogUtils.safeSummary(rejected));
        } finally {
            if (!submitted) {
                probeRunning.set(false);
            }
        }
        try {
            ProbeOutcome outcome = task.outcome.get(probeWaitTimeoutMillis, TimeUnit.MILLISECONDS);
            if (!outcome.up()) {
                return recordFailure(outcome.failureWarning());
            }
            hadFailure = false;
            return new Snapshot(true, outcome.aiAvailable());
        } catch (TimeoutException timedOut) {
            task.cancel();
            return recordFailure("Health check database probe timed out after " + probeWaitTimeoutMillis + " ms.");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            task.cancel();
            return null;
        } catch (Exception unavailable) {
            return recordFailure("Health check database probe failed: " + ExceptionLogUtils.safeSummary(unavailable));
        }
    }

    private Snapshot recordFailure(String warning) {
        if (!hadFailure) {
            log.warn(warning);
        }
        hadFailure = true;
        return DOWN;
    }

    private ProbeOutcome probeDatabase() {
        try (Connection connection = dataSource.getConnection()) {
            if (!connection.isValid(DATABASE_CHECK_TIMEOUT_SECONDS)) {
                return new ProbeOutcome(false, false, "Health check database probe returned invalid connection.");
            }
        } catch (Exception unavailable) {
            return new ProbeOutcome(
                    false, false, "Health check database probe failed: " + ExceptionLogUtils.safeSummary(unavailable));
        }
        // After the probe's connection is back in the pool: the settings read borrows its own.
        return new ProbeOutcome(true, aiAvailable(), null);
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
