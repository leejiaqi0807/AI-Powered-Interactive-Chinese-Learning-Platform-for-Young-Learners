package com.example.aichinese.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.example.aichinese.service.ai.AiProviderPrompt;
import com.example.aichinese.service.ai.AiTextTarget;
import com.example.aichinese.support.ApiIntegrationTest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class CostGuardIntegrationTests extends ApiIntegrationTest {
    private static final AiTextTarget CLAUDE = new AiTextTarget("anthropic", "https://api.anthropic.com",
            "simulation-only", "claude-opus-5-5", null);
    @Autowired DataSource source;
    private OutboundCostGuard guard;

    @BeforeEach
    void setup() {
        guard = new OutboundCostGuard(source, true, "synthetic-secret-for-test-ledger-only");
        assertThat(count()).isZero();
    }

    @AfterEach
    void clean() {
        jdbc.update("DELETE FROM cost_reservations");
        jdbc.update("UPDATE cost_service_state SET blocked_until=0,declined=0,last_decline=0");
    }

    long count() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM cost_reservations", Long.class);
    }

    private OutboundCostGuard.Permit ask(long actor, String feature, String question) {
        return guard.text(actor, CLAUDE,
                new AiProviderPrompt(feature, "test", question, false, List.of(), null), 128);
    }

    @Test
    void malformedConfigurationDoesNotTurnIntoUnlimitedCalls() {
        assertThatThrownBy(() -> new OutboundCostGuard(source, true, "short")).isInstanceOf(IllegalStateException.class);
        var wrong = new AiTextTarget("anthropic", "https://example.invalid", "fake", CLAUDE.model(), null);
        assertThat(guard.text(1, wrong, new AiProviderPrompt("CHAT_TUTOR", "test", "text", false, List.of(), null),
                128).allowed()).isFalse();
        assertThat(count()).isZero();
    }

    @ParameterizedTest
    @CsvSource({"-1,5", "8,-1", "0,0"})
    void unconfirmedUsageCannotRefundTheReservation(int input, int output) {
        long reserved;
        try (var p = ask(18, "CHAT_TUTOR", "unconfirmed")) {
            assertThat(p.allowed()).isTrue();
            reserved = jdbc.queryForObject("SELECT amount FROM cost_reservations", Long.class);
            p.tokens(input, output);
        }
        assertThat(jdbc.queryForObject("SELECT amount FROM cost_reservations WHERE outcome='ERROR' "
                + "AND input_tokens IS NULL AND output_tokens IS NULL", Long.class)).isEqualTo(reserved).isPositive();
    }

    @Test
    void actualOverrunIsChargedOnceAndOnlyPausesTheAffectedProvider() {
        try (var p = ask(18, "CHAT_TUTOR", "overrun")) {
            assertThat(p.allowed()).isTrue();
            p.tokens(5000, 1000);
            p.tokens(2, 1);
        }
        assertThat(jdbc.queryForObject("SELECT amount FROM cost_reservations WHERE outcome='SENT' "
                + "AND input_tokens=5000 AND output_tokens=1000", Long.class))
                .isEqualTo(OutboundCostGuard.quote(5000, 1000));
        assertThat(ask(19, "CHAT_TUTOR", "after overrun").allowed()).isFalse();
        assertThat(count()).isOne();
        try (var mail = reserve("MAIL", 14)) {
            assertThat(mail.allowed()).isTrue();
            mail.complete(true);
        }
    }

    @ParameterizedTest
    @CsvSource({"other,claude-opus-5-5", "anthropic,unpriced"})
    void unknownPricingNeverCreatesAReservation(String provider, String model) {
        var target = new AiTextTarget(provider, CLAUDE.baseUrl(), "simulation-only", model, null);
        assertThat(guard.text(1, target, new AiProviderPrompt("CHAT_TUTOR", "test", "text", false, List.of(), null),
                128).allowed()).isFalse();
        assertThat(count()).isZero();
    }

    @Test
    void identicalConcurrentSubmissionsProduceOneReservationEvenAcrossRollback() throws Exception {
        var release = new CountDownLatch(1);
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<Boolean>> results = new ArrayList<>();
            for (int i = 0; i < 8; i++) {
                results.add(pool.submit(() -> {
                    release.await();
                    try (var permit = guard.mail("recipient@example.invalid", "subject", "body")) {
                        if (permit.allowed()) permit.complete(true);
                        return permit.allowed();
                    }
                }));
            }
            release.countDown();
            int accepted = 0;
            for (var f : results) if (f.get()) accepted++;
            assertThat(accepted).isOne();
        }
        new TransactionTemplate(new DataSourceTransactionManager(source)).executeWithoutResult(status -> {
            try (var p = ask(7, "CHAT_TUTOR", "private question")) {
                assertThat(p.allowed()).isTrue();
                p.tokens(300, 40);
                p.complete(false);
            }
            status.setRollbackOnly();
        });
        assertThat(count()).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT amount FROM cost_reservations WHERE service='CLAUDE' AND outcome='SENT'",
                Long.class)).isEqualTo(8600L);
        assertThat(jdbc.queryForList("SELECT OCTET_LENGTH(actor),OCTET_LENGTH(fingerprint) FROM cost_reservations"))
                .allSatisfy(row -> assertThat(row.values()).allSatisfy(v -> assertThat(v.toString()).isEqualTo("32")));
    }

    @Test
    void perMinutePerFeaturePerDayAndIndependentUsers() {
        for (int i = 0; i < 20; i++) {
            if (i % 5 == 0 && i > 0 && i != 10) {
                assertThat(ask(17, "LEARNING_PLAN", "burst").allowed()).isFalse();
                jdbc.update("UPDATE cost_reservations SET reserved_at=reserved_at-61");
            }
            try (var p = ask(17, i < 10 ? "CHAT_TUTOR" : "QUIZ_GENERATOR", "question-" + i)) {
                assertThat(p.allowed()).isTrue();
                p.tokens(10, 10);
            }
            if (i == 9) {
                jdbc.update("UPDATE cost_reservations SET reserved_at=reserved_at-61");
                assertThat(ask(17, "CHAT_TUTOR", "feature").allowed()).isFalse();
                // The next loop iteration verifies a different feature is still usable.
            }
        }
        jdbc.update("UPDATE cost_reservations SET reserved_at=reserved_at-61");
        assertThat(ask(17, "LEARNING_PLAN", "daily").allowed()).isFalse();
        assertThat(ask(18, "LEARNING_PLAN", "daily").allowed()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"MAIL", "SPEECH", "CLAUDE"})
    void dailyBoundaryAndExpiry(String service) {
        long limit = switch (service) { case "MAIL" -> 90; case "SPEECH" -> 30; default -> 8_000_000; };
        try (var p = reserve(service, 1)) {
            assertThat(p.allowed()).isTrue();
            p.complete(true);
        }
        long unit = jdbc.queryForObject("SELECT amount FROM cost_reservations", Long.class);
        jdbc.update("UPDATE cost_reservations SET amount=?", limit - unit);
        try (var p = reserve(service, 2)) {
            assertThat(p.allowed()).isTrue();
            p.complete(true);
        }
        assertThat(reserve(service, 3).allowed()).isFalse();
        assertThat(jdbc.queryForObject("SELECT SUM(amount) FROM cost_reservations", Long.class)).isEqualTo(limit);
        jdbc.update("UPDATE cost_reservations SET reserved_at=UNIX_TIMESTAMP()-3024001 WHERE amount=?", unit);
        guard.expireUsage();
        assertThat(count()).isOne();
    }

    @ParameterizedTest
    @ValueSource(strings = {"MAIL", "SPEECH", "CLAUDE"})
    void monthlyCapUsesPriorDaysEvenWhenTodayIsEmpty(String service) throws Exception {
        // Freeze this private connection only, at midday 15 June. No dependency on the host calendar.
        try (var connection = source.getConnection()) {
            var session = new org.springframework.jdbc.datasource.SingleConnectionDataSource(connection, true);
            var local = new org.springframework.jdbc.core.JdbcTemplate(session);
            local.execute("SET timestamp=1781524800");
            try {
                guard = new OutboundCostGuard(session, true, "synthetic-secret-for-test-ledger-only");
                try (var first = reserve(service, 51)) {
                    assertThat(first.allowed()).isTrue();
                    first.complete(true);
                }
                long cap = switch (service) { case "MAIL" -> 2700; case "SPEECH" -> 300; default -> 80_000_000; };
                local.update("UPDATE cost_reservations SET usage_day='2026-06-14', amount=?", cap);
                assertThat(reserve(service, 52).allowed()).isFalse();
                local.update("UPDATE cost_reservations SET usage_day='2026-05-31'");
                try (var next = reserve(service, 53)) {
                    assertThat(next.allowed()).isTrue();
                    next.complete(true);
                }
            } finally {
                local.execute("SET timestamp=DEFAULT");
            }
        }
    }

    private OutboundCostGuard.Permit reserve(String service, int n) {
        return switch (service) {
            case "MAIL" -> guard.mail("fixture" + n + "@example.invalid", "subject", "body");
            case "SPEECH" -> guard.speech(n, "你好", new byte[]{1}, false);
            default -> ask(n, "CHAT_TUTOR", "hello");
        };
    }

    @Test
    void rejectedServicePausesLocallyAndRecoversAfterCooldown() {
        var p = reserve("SPEECH", 1);
        p.upstreamRejected();
        assertThat(reserve("SPEECH", 2).allowed()).isFalse();
        assertThat(reserve("MAIL", 2).allowed()).isTrue();
        jdbc.update("UPDATE cost_service_state SET blocked_until=UNIX_TIMESTAMP()-1 WHERE service='SPEECH'");
        assertThat(reserve("SPEECH", 3).allowed()).isTrue();
    }
}
