package com.example.aichinese.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BooleanSupplier;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.CannotCreateTransactionException;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.controller.HealthController;
import com.example.aichinese.service.ai.AiTestSupport;

class HealthControllerTests {

    @Test
    void reportsDownAndDegradedWhenDatabaseRefusesConnection() throws Exception {
        DataSource unreachable = mock(DataSource.class);
        when(unreachable.getConnection()).thenThrow(new SQLException("Connection refused"));

        AtomicInteger aiReads = new AtomicInteger();
        try (var probe = new DatabaseHealthProbe(unreachable, () -> aiReads.incrementAndGet() > 0, () -> 1L)) {
            HealthController health = new HealthController(probe);
            var entity = health.getHealth();
            assertThat(entity.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
            var response = entity.getBody();
            assertThat(response).isNotNull();
            assertThat(response.success()).isFalse();
            assertThat(response.message()).isEqualTo("Service is degraded");
            assertThat(response.data().status()).isEqualTo("DOWN");
            assertThat(response.data().ai()).isEqualTo("UNAVAILABLE");
            // Without a database the AI settings are not read at all.
            assertThat(aiReads).hasValue(0);
        }
    }

    @Test
    void reportsDownWhenConnectionIsInvalidAndCoalescesProbesWithinTtl() throws Exception {
        DataSource dataSource = mock(DataSource.class);
        Connection invalid = mock(Connection.class);
        Connection valid = validConnection();
        when(invalid.createStatement()).thenThrow(new SQLException("Invalid connection"));
        when(dataSource.getConnection()).thenReturn(invalid, valid);

        AtomicLong now = new AtomicLong(1_000L);
        try (var probe = new DatabaseHealthProbe(dataSource, () -> false, now::get)) {
            HealthController health = new HealthController(probe);
            var firstDown = health.getHealth();
            assertThat(firstDown.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
            assertThat(firstDown.getBody().data().status()).isEqualTo("DOWN");
            // Within 3-second TTL, cached result is reused without touching the pool again.
            now.addAndGet(Duration.ofSeconds(1).toNanos());
            var cachedDown = health.getHealth();
            assertThat(cachedDown.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
            assertThat(cachedDown.getBody().data().status()).isEqualTo("DOWN");
            verify(dataSource).getConnection();

            // After TTL expires, probe re-checks and observes recovery.
            now.addAndGet(Duration.ofSeconds(3).toNanos());
            var recoveredEntity = health.getHealth();
            assertThat(recoveredEntity.getStatusCode()).isEqualTo(HttpStatus.OK);
            var recovered = recoveredEntity.getBody();
            assertThat(recovered).isNotNull();
            assertThat(recovered.success()).isTrue();
            assertThat(recovered.message()).isEqualTo("Service is running");
            assertThat(recovered.data().status()).isEqualTo("UP");
            verify(dataSource, times(2)).getConnection();
        }
    }

    /**
     * The AI flag comes from the same cached probe as the database check, so a burst of health requests reads the AI
     * settings once per cache period; a settings read that fails (here a transaction that cannot start, which is not a
     * DataAccessException) only makes AI unavailable, never an error response.
     */
    @Test
    void readsTheAiSettingsOncePerProbeAndReportsAFailedReadAsUnavailable() throws Exception {
        DataSource dataSource = healthyDataSource();
        AtomicInteger aiReads = new AtomicInteger();
        AtomicBoolean settingsUnreadable = new AtomicBoolean(false);
        BooleanSupplier aiCheck = () -> {
            aiReads.incrementAndGet();
            if (settingsUnreadable.get()) {
                throw new CannotCreateTransactionException("Could not open JPA EntityManager for transaction");
            }
            return true;
        };
        AtomicLong now = new AtomicLong(1_000L);
        try (var probe = new DatabaseHealthProbe(dataSource, aiCheck, now::get)) {
            HealthController health = new HealthController(probe);
            for (int request = 0; request < 5; request++) {
                var entity = health.getHealth();
                assertThat(entity.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(entity.getBody().data().ai()).isEqualTo("AVAILABLE");
            }
            assertThat(aiReads).hasValue(1);
            verify(dataSource).getConnection();
            // Saved AI settings show at once.
            probe.expire();
            health.getHealth();
            health.getHealth();
            assertThat(aiReads).hasValue(2);

            now.addAndGet(Duration.ofSeconds(4).toNanos());
            settingsUnreadable.set(true);
            var entity = health.getHealth();
            assertThat(entity.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(entity.getBody().data().status()).isEqualTo("UP");
            assertThat(entity.getBody().data().ai()).isEqualTo("UNAVAILABLE");
            assertThat(aiReads).hasValue(3);
        }
    }

    /** Wired to the AI settings: AVAILABLE only while a text feature can reach its provider. */
    @Test
    void reportsAiAvailableOnlyWhenATextFeatureCanBeUsed() throws Exception {
        DataSource dataSource = healthyDataSource();
        AiProperties configured = new AiProperties();
        configured.setEnableRealProvider(true);
        configured.setApiKey("server-key");
        AiProperties switchedOff = new AiProperties();
        switchedOff.setApiKey("server-key");

        try (var on = new DatabaseHealthProbe(dataSource, AiTestSupport.availability(configured));
                var off = new DatabaseHealthProbe(dataSource, AiTestSupport.availability(switchedOff))) {
            assertThat(new HealthController(on).getHealth().getBody().data().ai()).isEqualTo("AVAILABLE");
            assertThat(new HealthController(off).getHealth().getBody().data().ai()).isEqualTo("UNAVAILABLE");
        }
    }

    @Test
    void stalledAiSettingsNeverTurnAHealthyDatabaseIntoAnOutage() throws Exception {
        DataSource dataSource = healthyDataSource();
        AtomicLong now = new AtomicLong();
        AtomicInteger reads = new AtomicInteger();
        CountDownLatch release = new CountDownLatch(1);
        CountDownLatch interrupted = new CountDownLatch(1);
        BooleanSupplier settings = () -> {
            reads.incrementAndGet();
            while (release.getCount() > 0) {
                try {
                    release.await();
                } catch (InterruptedException ignored) {
                    interrupted.countDown();
                }
            }
            return true;
        };
        try (var probe = new DatabaseHealthProbe(dataSource, settings, now::get, 500L)) {
            var health = new HealthController(probe);
            var response = health.getHealth();
            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(response.getBody().data()).isEqualTo(new HealthController.HealthResponse("UP", "UNAVAILABLE"));
            assertThat(interrupted.await(2, TimeUnit.SECONDS)).isTrue();
            now.addAndGet(Duration.ofSeconds(4).toNanos());
            assertThat(probe.check()).isEqualTo(new DatabaseHealthProbe.Snapshot(true, false));
            verify(dataSource, times(2)).getConnection();
            assertThat(reads).hasValue(1);

            release.countDown();
            assertThat(awaitRecovery(() -> probe.check().aiAvailable(), now)).isTrue();
        } finally {
            release.countDown();
        }
    }

    @Test
    void shortCircuitsSubsequentProbesWhilePreviousWorkerIsStalledIgnoringInterrupts() throws Exception {
        CountDownLatch interrupted = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicBoolean stall = new AtomicBoolean(false);
        Connection valid = validConnection();
        DataSource stalled = mock(DataSource.class);
        when(stalled.getConnection()).thenAnswer(invocation -> {
            if (!stall.get()) {
                return valid;
            }
            while (true) {
                try {
                    if (release.await(10, TimeUnit.MILLISECONDS)) {
                        break;
                    }
                } catch (InterruptedException ignored) {
                    // A stalled driver receives the interrupt but does not stop.
                    interrupted.countDown();
                }
            }
            throw new SQLException("Released after test");
        });

        AtomicLong now = new AtomicLong(1_000L);
        try (var probe = new DatabaseHealthProbe(stalled, () -> false, now::get, 400L)) {
            // Warm up the background worker thread and Mockito stub before engaging the stall.
            assertThat(probe.check().databaseUp()).isTrue();
            now.addAndGet(Duration.ofSeconds(4).toNanos());
            stall.set(true);

            assertThat(probe.check().databaseUp()).isFalse();
            assertThat(interrupted.await(2, TimeUnit.SECONDS)).isTrue();

            // After TTL expires, the stalled worker is still running: must return false without queueing a new connect.
            now.addAndGet(Duration.ofSeconds(4).toNanos());
            assertThat(probe.check().databaseUp()).isFalse();
            verify(stalled, times(2)).getConnection();

            // Once the stalled worker finishes, subsequent probes recover cleanly.
            stall.set(false);
            release.countDown();
            assertThat(awaitRecovery(() -> probe.check().databaseUp(), now)).isTrue();
        } finally {
            release.countDown();
        }
    }

    @Test
    void recoversAfterCallerInterruptCancelsProbeBeforeWorkerStarts() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        AtomicBoolean blockFirst = new AtomicBoolean(true);
        DataSource dataSource = mock(DataSource.class);
        Connection valid = validConnection();
        when(dataSource.getConnection()).thenAnswer(invocation -> {
            if (blockFirst.compareAndSet(true, false)) {
                release.await(2, TimeUnit.SECONDS);
            }
            return valid;
        });

        AtomicLong now = new AtomicLong(1_000L);
        try (var probe = new DatabaseHealthProbe(dataSource, () -> false, now::get, 500L)) {
            Thread.currentThread().interrupt();
            assertThat(probe.check().databaseUp()).isFalse();
            assertThat(Thread.interrupted()).isTrue();

            release.countDown();
            // Cancellation before the worker starts must also allow recovery.
            assertThat(awaitRecovery(() -> probe.check().databaseUp(), now)).isTrue();
        } finally {
            release.countDown();
            Thread.interrupted();
        }
    }

    private static DataSource healthyDataSource() throws SQLException {
        DataSource dataSource = mock(DataSource.class);
        Connection valid = validConnection();
        when(dataSource.getConnection()).thenReturn(valid);
        return dataSource;
    }

    private static Connection validConnection() throws SQLException {
        Connection valid = mock(Connection.class);
        var statement = mock(java.sql.Statement.class);
        var rows = mock(java.sql.ResultSet.class);
        when(valid.createStatement()).thenReturn(statement);
        when(statement.executeQuery("SELECT 1 FROM flyway_schema_history WHERE success=1 LIMIT 1")).thenReturn(rows);
        when(rows.next()).thenReturn(true);
        when(rows.getInt(1)).thenReturn(1);
        return valid;
    }

    private static boolean awaitRecovery(BooleanSupplier available, AtomicLong now) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
        while (System.nanoTime() < deadline) {
            now.addAndGet(Duration.ofSeconds(4).toNanos());
            if (available.getAsBoolean()) {
                return true;
            }
            Thread.sleep(10);
        }
        return false;
    }
}
