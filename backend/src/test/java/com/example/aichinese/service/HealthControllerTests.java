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
        DatabaseHealthProbe probe = new DatabaseHealthProbe(unreachable, () -> aiReads.incrementAndGet() > 0, () -> 1L);
        HealthController health = new HealthController(probe);
        try {
            var entity = health.getHealth();
            assertThat(entity.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
            assertThat(entity.getHeaders().getCacheControl()).contains("no-store");
            var response = entity.getBody();
            assertThat(response).isNotNull();
            assertThat(response.success()).isFalse();
            assertThat(response.message()).isEqualTo("Service is degraded");
            assertThat(response.data().status()).isEqualTo("DOWN");
            assertThat(response.data().ai()).isEqualTo("UNAVAILABLE");
            // Without a database the AI settings are not read at all.
            assertThat(aiReads).hasValue(0);
        } finally {
            probe.shutdown();
        }
    }

    @Test
    void reportsDownWhenConnectionIsInvalidAndCoalescesProbesWithinTtl() throws Exception {
        DataSource dataSource = mock(DataSource.class);
        Connection invalid = mock(Connection.class);
        Connection valid = mock(Connection.class);
        when(invalid.isValid(2)).thenReturn(false);
        when(valid.isValid(2)).thenReturn(true);
        when(dataSource.getConnection()).thenReturn(invalid, valid);

        AtomicLong now = new AtomicLong(1_000L);
        DatabaseHealthProbe probe = new DatabaseHealthProbe(dataSource, () -> false, now::get);
        HealthController health = new HealthController(probe);
        try {
            var firstDown = health.getHealth();
            assertThat(firstDown.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
            assertThat(firstDown.getBody().data().status()).isEqualTo("DOWN");
            // Within 3-second TTL, cached result is reused without touching the pool again.
            now.addAndGet(Duration.ofSeconds(1).toNanos());
            var cachedDown = health.getHealth();
            assertThat(cachedDown.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
            assertThat(cachedDown.getBody().data().status()).isEqualTo("DOWN");
            verify(dataSource, times(1)).getConnection();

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
        } finally {
            probe.shutdown();
        }
    }

    /**
     * The AI flag comes from the same cached probe as the database check, so a burst of health requests reads the AI
     * settings once per cache period; a settings read that fails (here a transaction that cannot start, which is not a
     * DataAccessException) only makes AI unavailable, never an error response.
     */
    @Test
    void readsTheAiSettingsOncePerProbeAndReportsAFailedReadAsUnavailable() throws Exception {
        DataSource dataSource = mock(DataSource.class);
        Connection valid = mock(Connection.class);
        when(valid.isValid(2)).thenReturn(true);
        when(dataSource.getConnection()).thenReturn(valid);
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
        DatabaseHealthProbe probe = new DatabaseHealthProbe(dataSource, aiCheck, now::get);
        HealthController health = new HealthController(probe);
        try {
            for (int request = 0; request < 5; request++) {
                var entity = health.getHealth();
                assertThat(entity.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(entity.getBody().data().ai()).isEqualTo("AVAILABLE");
            }
            assertThat(aiReads).hasValue(1);
            verify(dataSource, times(1)).getConnection();

            now.addAndGet(Duration.ofSeconds(4).toNanos());
            settingsUnreadable.set(true);
            var entity = health.getHealth();
            assertThat(entity.getStatusCode()).isEqualTo(HttpStatus.OK);
            assertThat(entity.getBody().data().status()).isEqualTo("UP");
            assertThat(entity.getBody().data().ai()).isEqualTo("UNAVAILABLE");
            assertThat(aiReads).hasValue(2);
        } finally {
            probe.shutdown();
        }
    }

    /** Wired to the AI settings: AVAILABLE only while a text feature can reach its provider. */
    @Test
    void reportsAiAvailableOnlyWhenATextFeatureCanBeUsed() throws Exception {
        DataSource dataSource = mock(DataSource.class);
        Connection valid = mock(Connection.class);
        when(valid.isValid(2)).thenReturn(true);
        when(dataSource.getConnection()).thenReturn(valid);
        AiProperties configured = new AiProperties();
        configured.setEnableRealProvider(true);
        configured.setApiKey("server-key");
        AiProperties switchedOff = new AiProperties();
        switchedOff.setApiKey("server-key");

        DatabaseHealthProbe on = new DatabaseHealthProbe(dataSource, AiTestSupport.availability(configured));
        DatabaseHealthProbe off = new DatabaseHealthProbe(dataSource, AiTestSupport.availability(switchedOff));
        try {
            assertThat(new HealthController(on).getHealth().getBody().data().ai()).isEqualTo("AVAILABLE");
            assertThat(new HealthController(off).getHealth().getBody().data().ai()).isEqualTo("UNAVAILABLE");
        } finally {
            on.shutdown();
            off.shutdown();
        }
    }

    @Test
    void shortCircuitsSubsequentProbesWhilePreviousWorkerIsStalledIgnoringInterrupts() throws Exception {
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicBoolean stall = new AtomicBoolean(false);
        Connection valid = mock(Connection.class);
        when(valid.isValid(2)).thenReturn(true);
        DataSource stalled = mock(DataSource.class);
        when(stalled.getConnection()).thenAnswer(invocation -> {
            if (!stall.get()) {
                return valid;
            }
            entered.countDown();
            while (true) {
                try {
                    if (release.await(10, TimeUnit.MILLISECONDS)) {
                        break;
                    }
                } catch (InterruptedException ignored) {
                    // Simulate an uninterruptible JDBC driver blocking inside socket connect.
                }
            }
            throw new SQLException("Released after test");
        });

        AtomicLong now = new AtomicLong(1_000L);
        DatabaseHealthProbe probe = new DatabaseHealthProbe(stalled, () -> false, now::get, 400L);
        try {
            // Warm up the background worker thread and Mockito stub before engaging the stall.
            assertThat(probe.check().databaseUp()).isTrue();
            now.addAndGet(Duration.ofSeconds(4).toNanos());
            stall.set(true);

            assertThat(probe.check().databaseUp()).isFalse();
            assertThat(entered.await(2, TimeUnit.SECONDS)).isTrue();

            // After TTL expires, the stalled worker is still running: must return false without queueing a new connect.
            now.addAndGet(Duration.ofSeconds(4).toNanos());
            assertThat(probe.check().databaseUp()).isFalse();
            verify(stalled, times(2)).getConnection();

            // Once the stalled worker finishes, subsequent probes recover cleanly.
            stall.set(false);
            release.countDown();
            assertThat(awaitDatabaseUp(probe, now)).isTrue();
        } finally {
            release.countDown();
            probe.shutdown();
        }
    }

    @Test
    void recoversAfterCallerInterruptCancelsProbeBeforeWorkerStarts() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        AtomicBoolean blockFirst = new AtomicBoolean(true);
        DataSource dataSource = mock(DataSource.class);
        Connection valid = mock(Connection.class);
        when(valid.isValid(2)).thenReturn(true);
        when(dataSource.getConnection()).thenAnswer(invocation -> {
            if (blockFirst.compareAndSet(true, false)) {
                release.await(2, TimeUnit.SECONDS);
            }
            return valid;
        });

        AtomicLong now = new AtomicLong(1_000L);
        DatabaseHealthProbe probe = new DatabaseHealthProbe(dataSource, () -> false, now::get, 500L);
        try {
            Thread.currentThread().interrupt();
            assertThat(probe.check().databaseUp()).isFalse();
            assertThat(Thread.interrupted()).isTrue();

            release.countDown();
            // Even if cancellation happened before the worker completed, probeRunning must reset and allow recovery.
            assertThat(awaitDatabaseUp(probe, now)).isTrue();
        } finally {
            release.countDown();
            Thread.interrupted();
            probe.shutdown();
        }
    }

    private static boolean awaitDatabaseUp(DatabaseHealthProbe probe, AtomicLong now) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
        while (System.nanoTime() < deadline) {
            now.addAndGet(Duration.ofSeconds(4).toNanos());
            if (probe.check().databaseUp()) {
                return true;
            }
            Thread.sleep(10);
        }
        return false;
    }
}
