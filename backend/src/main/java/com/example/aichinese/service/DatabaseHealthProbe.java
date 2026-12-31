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

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import com.example.aichinese.service.ai.AiAvailabilityService;
import com.example.aichinese.observability.Signals;
import com.example.aichinese.util.RequestIdHolder;

import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;

/**
 * Database readiness probe with short-TTL result coalescing, bounded connection acquisition time, and deduplicated
 * failure logging so public health-check bursts cannot exhaust HikariCP, stall servlet threads, or flood logs during
 * an outage. The same probe also reads whether an AI text feature is available (its settings live in the database), so
 * that read shares the cache, the coalescing and the time limit; any failure there only makes AI unavailable.
 */
@Slf4j
@Component
public class DatabaseHealthProbe implements AutoCloseable {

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

    private volatile Snapshot cached;
    private volatile long generation;
    private long settingsGeneration = -1;
    private boolean available;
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

    /** Core readiness never runs or waits on an optional settings lookup. */
    public boolean ready() {
        return core(deadline()).databaseUp();
    }

    private long deadline() {
        return System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(probeWaitTimeoutMillis);
    }

    public Snapshot check() {
        long until = deadline();
        Snapshot current = core(until);
        if (!current.databaseUp()) return DOWN;
        synchronized (settings) {
            long version = generation;
            if (current != cached) return new Snapshot(current.databaseUp(), false);
            if (settingsGeneration != version) {
                try {
                    available = aiAvailable(until);
                    settingsGeneration = version;
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    return DOWN;
                }
            }
            return new Snapshot(true, available);
        }
    }

    private synchronized Snapshot core(long deadline) {
        if (cached != null && expiresAtNanos - nanoClock.getAsLong() > 0) return cached;
        long started = Signals.begin("db_probe");
        String outcome = "error";
        try {
            boolean up = database.run(this::probeDatabase, deadline);
            outcome = up ? "ok" : "unavailable";
            return update(up);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            outcome = "cancelled";
            return DOWN;
        } catch (ExecutionException | TimeoutException | RuntimeException error) {
            outcome = Signals.outcome(error);
            return update(false);
        } finally {
            Signals.end("db_probe", started, outcome);
        }
    }

    private Snapshot update(boolean up) {
        if (cached == null || up != cached.databaseUp()) {
            if (!up) log.warn("event=database_readiness state=down");
            else if (cached != null) log.info("event=database_readiness state=recovered");
        }
        generation++;
        cached = up ? new Snapshot(true, false) : DOWN;
        expiresAtNanos = nanoClock.getAsLong() + CACHE_TTL_NANOS;
        return cached;
    }

    private boolean probeDatabase() throws SQLException {
        try (Connection connection = dataSource.getConnection();
             var statement = connection.createStatement()) {
            statement.setQueryTimeout(DATABASE_CHECK_TIMEOUT_SECONDS);
            try (var rows = statement.executeQuery("SELECT 1 FROM flyway_schema_history WHERE success=1 LIMIT 1")) {
                return rows.next() && rows.getInt(1) == 1;
            }
        }
    }

    private boolean aiAvailable(long deadline) throws InterruptedException {
        long started = Signals.begin("ai_config");
        String result = "cancelled";
        try {
            boolean configured = settings.run(aiCheck::getAsBoolean, deadline);
            result = configured ? "ok" : "completed";
            return configured;
        } catch (ExecutionException | TimeoutException | RuntimeException unreadable) {
            result = Signals.outcome(unreadable);
            return false;
        } finally {
            Signals.end("ai_config", started, result);
        }
    }

    /** Serialized separately for each kind of probe. Never queue another task behind one that ignored interruption. */
    private final class BoundedCheck {
        private Future<?> worker;

        boolean run(Callable<Boolean> check, long deadline)
                throws InterruptedException, ExecutionException, TimeoutException {
            if ((worker != null && !worker.isDone()) || deadline - System.nanoTime() <= 0) {
                throw new TimeoutException();
            }
            // Cancel the inner task to interrupt JDBC. The outer future tracks when run() really exits.
            String id = RequestIdHolder.get();
            FutureTask<Boolean> task = new FutureTask<>(() -> {
                if (id != null) RequestIdHolder.bind(id);
                try {
                    return check.call();
                } finally {
                    RequestIdHolder.unbind();
                }
            });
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
