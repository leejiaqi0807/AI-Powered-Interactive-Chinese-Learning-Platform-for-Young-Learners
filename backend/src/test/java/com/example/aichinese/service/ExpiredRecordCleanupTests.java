package com.example.aichinese.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;

import com.example.aichinese.service.account.RefreshTokenService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.ConcurrentTransactions;

class ExpiredRecordCleanupTests extends ApiIntegrationTest {

    @Autowired
    private ExpiredRecordCleanup cleanup;

    @Autowired
    private RefreshTokenService refreshTokenService;

    @Autowired
    private PlatformTransactionManager transactionManager;

    /** The first token of a sign-in dates it, and a rotated one presented again must still end it. */
    @Test
    void aSignInKeepsItsTokensUntilTheLastOneExpires() throws Exception {
        var learner = registerLearner("token-cleanup").principal();
        var user = userRepository.findById(learner.getUserId()).orElseThrow();
        String ended = refreshTokenService.issue(user, true).sessionId();
        String running = refreshTokenService.issue(user, true).sessionId();
        for (String signIn : new String[] { ended, running }) {
            expire(signIn);
            addRotatedCopy(signIn);
        }
        jdbc.update("update refresh_tokens set expires_at = ? where family_id = ? and rotated_at is null",
                Timestamp.valueOf(LocalDateTime.now().plusMinutes(5)), running);
        LocalDateTime signedIn = refreshTokenService.sessionStartedAt(user.getId(), running);

        cleanup.run();

        assertThat(tokens(ended)).isZero();
        assertThat(tokens(running)).isEqualTo(2);
        assertThat(refreshTokenService.sessionStartedAt(user.getId(), running)).isEqualTo(signedIn);
        // The sign-in that registration started has not expired.
        assertThat(tokens(learner.getSessionId())).isOne();
    }

    @Test
    void receiptsStayForThirtyDaysAndMoreThanOneBatchGoes() {
        String recent = receipt(29);
        IntStream.rangeClosed(0, ExpiredRecordCleanup.BATCH_SIZE).forEach(index -> receipt(31));

        cleanup.run();

        assertThat(oldReceipts()).isZero();
        assertThat(jdbc.queryForObject("select count(*) from operation_receipts where operation_id = ?", Long.class, recent))
                .isOne();
    }

    /** A retry holds its receipt while it runs. The cleanup neither waits for it nor takes it away. */
    @Test
    void aReceiptInUseIsLeftForTheNextRun() {
        String used = receipt(31);
        String idle = receipt(31);
        ConcurrentTransactions.readCommitted(transactionManager).executeWithoutResult(status -> {
            jdbc.queryForList("select operation_id from operation_receipts where operation_id = ? for update", used);
            CompletableFuture.runAsync(cleanup::run).orTimeout(10, TimeUnit.SECONDS).join();
            assertThat(jdbc.queryForList("select operation_id from operation_receipts where operation_id in (?, ?)",
                    String.class, used, idle)).containsExactly(used);
        });

        cleanup.run();

        assertThat(oldReceipts()).isZero();
    }

    private void expire(String signIn) {
        jdbc.update("update refresh_tokens set created_at = ?, expires_at = ? where family_id = ?",
                Timestamp.valueOf(LocalDateTime.now().minusDays(8)), Timestamp.valueOf(LocalDateTime.now().minusDays(1)), signIn);
    }

    private void addRotatedCopy(String signIn) {
        jdbc.update("""
                insert into refresh_tokens (user_id, family_id, token_hash, persistent, created_at, updated_at, expires_at,
                    revoked_at, rotated_at, replaced_by_token_hash)
                select user_id, family_id, ?, persistent, created_at, updated_at, expires_at, created_at, created_at, token_hash
                from refresh_tokens where family_id = ?
                """, SecureTokens.sha256Hex(UUID.randomUUID().toString()), signIn);
    }

    private long tokens(String signIn) {
        return jdbc.queryForObject("select count(*) from refresh_tokens where family_id = ?", Long.class, signIn);
    }

    private String receipt(int daysAgo) {
        String key = UUID.randomUUID().toString();
        jdbc.update("""
                insert into operation_receipts (operation_id, request_hash, created_at)
                values (?, ?, current_timestamp(6) - interval ? day)
                """, key, SecureTokens.sha256Hex(key), daysAgo);
        return key;
    }

    private long oldReceipts() {
        return jdbc.queryForObject("select count(*) from operation_receipts where created_at < now() - interval 30 day", Long.class);
    }
}
