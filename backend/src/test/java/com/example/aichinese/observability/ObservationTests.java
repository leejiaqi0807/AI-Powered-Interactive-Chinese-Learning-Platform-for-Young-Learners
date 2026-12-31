package com.example.aichinese.observability;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import javax.sql.DataSource;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.mock.web.*;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;

import com.example.aichinese.config.RequestIdFilter;
import com.example.aichinese.controller.HealthController;
import com.example.aichinese.service.DatabaseHealthProbe;
import com.example.aichinese.util.RequestIdHolder;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.LoggingEvent;
import jakarta.servlet.AsyncEvent;
import tools.jackson.databind.json.JsonMapper;

class ObservationTests {
    private final RequestIdFilter filter = new RequestIdFilter();

    @AfterEach void clear() { RequestIdHolder.unbind(); }

    @Test void fixedDimensionsIgnoreArbitraryTextAndKeepFiniteBuckets() throws Exception {
        long old = Signals.count("api", "ok");
        String bait = UUID.randomUUID().toString();
        Signals.record(bait, 1, "ok");
        Signals.record("api", 1, bait);
        for (long ms : Signals.LIMITS_MS) Signals.record("api", ms * 1_000_000, "ok");
        Signals.record("api", TimeUnit.DAYS.toNanos(1), "ok");
        var json = new JsonMapper().valueToTree(Signals.snapshot(Map.of()));
        assertThat(json.toString()).doesNotContain(bait);
        var bins = json.path("operations").path("api").path("histogram");
        assertThat(bins.size()).isEqualTo(Signals.LIMITS_MS.length + 1);
        for (var bin : bins) assertThat(bin.asLong()).isPositive();
        assertThat(Signals.count("api", "ok") - old).isEqualTo(bins.size());
        assertThat(Signals.count(bait, "ok")).isZero();
    }

    @Test void onlyGeneratedIdsLinkTheRequestToDatabaseAndProvider() throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/students/secret-note");
        var response = new MockHttpServletResponse();
        request.addHeader("X-Request-Id", "pretend-private-input");
        request.setQueryString("key=sensitive-content");
        long prior = Signals.count("db_statement", "completed");
        filter.doFilter(request, response, (in, out) -> {
            var events = new DatabaseEvents();
            events.jdbcExecuteStatementStart();
            events.jdbcExecuteStatementEnd();
            events.jdbcExecuteBatchStart();
            events.jdbcExecuteBatchEnd();
            events.transactionCompletion(false);
            Signals.record("ai", 12000, "timeout");
            response.setStatus(504);
        });
        String id = response.getHeader("X-Request-Id");
        assertThat(Signals.validId(id)).isTrue();
        assertThat(RequestIdHolder.get()).isNull();
        var spans = Signals.events(System.currentTimeMillis());
        assertThat(spans).filteredOn(e -> id.equals(e.id())).extracting(Signals.Event::name)
                .contains("db_statement", "transaction", "ai", "api", "learn", "http_5xx");
        assertThat(new JsonMapper().writeValueAsString(spans))
                .doesNotContain("pretend-private-input", "secret-note", "sensitive-content");
        assertThat(Signals.count("db_statement", "completed") - prior).isEqualTo(2);
    }

    @Test void selfChecksNeverEnterTrafficAndTokensDoNotDependOnCallerInput() throws Exception {
        long before = Signals.count("api", "ok");
        long health = Signals.count("health", "ok");
        for (String path : new String[]{"", "/ready", "/live"}) {
            var request = new MockHttpServletRequest("GET", "/api/v1/health" + path);
            String id = UUID.randomUUID().toString();
            request.addHeader("X-Request-Id", id);
            var response = new MockHttpServletResponse();
            filter.doFilter(request, response, (in, out) -> {});
            assertThat(response.getHeader("X-Request-Id")).isNotBlank().isNotEqualTo(id);
        }
        assertThat(Signals.count("health", "ok") - health).isEqualTo(3);
        assertThat(Signals.count("api", "ok")).isEqualTo(before);
    }

    @Test void asyncTimeoutIsCountedOnlyOnCompletionAndUnwindsThreadContext() throws Exception {
        var request = new MockHttpServletRequest("POST", "/api/v1/ai/chat");
        var response = new MockHttpServletResponse();
        request.setAsyncSupported(true);
        long old = Signals.count("api", "timeout");
        filter.doFilter(request, response, (req, res) -> req.startAsync(req, res));
        var context = (MockAsyncContext) request.getAsyncContext();
        var listener = context.getListeners().getFirst();
        var event = new AsyncEvent(context);
        listener.onTimeout(event);
        assertThat(Signals.count("api", "timeout")).isEqualTo(old);
        listener.onComplete(event);
        listener.onComplete(event);
        assertThat(Signals.count("api", "timeout")).isEqualTo(old + 1);
        assertThat(RequestIdHolder.get()).isNull();
    }

    @Test void recentSpansAreCappedAndAgeOut() {
        RequestIdHolder.bind(UUID.randomUUID().toString());
        for (int i = 0; i < 310; i++) Signals.record("db_statement", i, "completed");
        assertThat(Signals.events(System.currentTimeMillis())).hasSize(256);
        assertThat(Signals.events(System.currentTimeMillis() + TimeUnit.MINUTES.toMillis(16))).isEmpty();
    }

    @Test void productionFormatterKeepsKnownAlertsAndExcludesThrowableArgumentsAndMdc() throws Exception {
        var formatter = new PrivateLogFormatter();
        var logger = (Logger) LoggerFactory.getLogger("test.safe.logging");
        String bait = "privateAI-content";
        var failure = new SQLException(bait);
        var e = new LoggingEvent(getClass().getName(), logger, Level.ERROR, "AI provider request failed {}",
                failure, new Object[]{bait + " Provider answered with HTTP 401."});
        e.setMDCPropertyMap(Map.of("requestId", bait, "authorization", bait));
        String output = formatter.format(e);
        assertThat(output).contains("AI provider request failed Provider answered with HTTP 401", "SQLException")
                .doesNotContain(bait, "authorization", "requestId");
        assertThat(new JsonMapper().readTree(output).path("level").asString()).isEqualTo("ERROR");
        String id = UUID.randomUUID().toString();
        var event = new LoggingEvent(getClass().getName(), logger, Level.WARN,
                "MS_ADMIN_SECURITY event={}", null, new Object[]{"ADMIN_NEW_DEVICE"});
        event.setMDCPropertyMap(Map.of("requestId", id));
        assertThat(formatter.format(event)).contains("MS_ADMIN_SECURITY event=ADMIN_NEW_DEVICE", id);
        var unknown = new LoggingEvent(getClass().getName(), logger, Level.WARN, bait, null, null);
        unknown.setMDCPropertyMap(Map.of());
        assertThat(formatter.format(unknown)).contains("component_event").doesNotContain(bait);
    }

    @Test void onlyPrivateSnapshotFilesAndNoRawTracesInMetrics(@TempDir Path root) throws Exception {
        Path dir = Files.createDirectory(root.resolve("live"));
        if (dir.getFileSystem().supportedFileAttributeViews().contains("posix")) {
            Files.setPosixFilePermissions(dir, java.nio.file.attribute.PosixFilePermissions.fromString("rwxr-x---"));
            assertThatIOException().isThrownBy(() -> ObservationSnapshot.validate(dir));
            Files.setPosixFilePermissions(dir, java.nio.file.attribute.PosixFilePermissions.fromString("rwx------"));
        }
        var factory = new DefaultListableBeanFactory();
        var observer = new ObservationSnapshot(dir.toString(), factory.getBeanProvider(DataSource.class),
                factory.getBeanProvider(ThreadPoolTaskExecutor.class));
        String id = UUID.randomUUID().toString();
        RequestIdHolder.bind(id);
        Signals.record("auth", 42, "ok");
        observer.start();
        try {
            observer.write();
            observer.write();
            String data = Files.readString(dir.resolve("metrics.json"));
            assertThat(data).contains("heapUsedBytes", "gcMs", "threads", "bounds", "histogram").doesNotContain(id);
            assertThat(Files.readString(dir.resolve("trace.json"))).contains(id);
            assertThat(dir).isDirectoryContaining(p -> p.getFileName().toString().equals("trace.json"));
            assertThatIOException().isThrownBy(() -> ObservationSnapshot.validate(Path.of(".")));
        } finally {
            observer.stop();
        }
    }

    @Test void livenessIsIndependentOfReadiness() {
        DatabaseHealthProbe probe = mock(DatabaseHealthProbe.class);
        var controller = new HealthController(probe);
        assertThat(controller.live().getBody()).containsEntry("status","UP");
        verifyNoInteractions(probe);
        when(probe.ready()).thenReturn(false, true);
        assertThat(controller.ready().getStatusCode().value()).isEqualTo(503);
        var result = controller.ready();
        assertThat(result.getBody()).containsOnly(entry("status", "UP"));
        assertThat(result.getHeaders().getCacheControl()).contains("no-store");
        verify(probe, times(2)).ready();
        verifyNoMoreInteractions(probe);
    }
}
