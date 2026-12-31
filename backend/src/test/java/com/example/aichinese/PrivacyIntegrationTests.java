package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.service.account.PrivacyLedger;

class PrivacyIntegrationTests extends ApiIntegrationTest {
    private static final String PATH = "/api/v1/users/me/privacy";
    @Autowired JdbcTemplate db;
    @Autowired PrivacyLedger ledger;

    @Autowired com.example.aichinese.service.account.AuthService auth;
    @Autowired org.springframework.transaction.PlatformTransactionManager tx;

    @Test
    void exportHandlesUnsetLegacyPreferenceWithoutEditingTheAccount() throws Exception {
        String email = uniqueEmail("legacy-export");
        long owner = auth.createAccount("Legacy", email, USER_PASSWORD, null,
                com.example.aichinese.entity.enums.RoleName.ADMIN).getId();
        String token = api.login(email, USER_PASSWORD);
        mockMvc.perform(api.jsonPost(PATH + "/export", token, Map.of("password", USER_PASSWORD)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.data.profile[0].email").value(email));
        assertThat(db.queryForObject("SELECT language_code FROM privacy_events WHERE user_id=? AND purpose='EXPORT'",
                String.class, owner)).isEqualTo("en");
        assertThat(db.queryForObject("SELECT preferred_language FROM users WHERE id=?", String.class, owner)).isNull();
    }

    @Test
    void exportRejectsOversizeUtf8BeforePasswordVerification() throws Exception {
        String token = api.registerStudent(uniqueEmail("export-proof"));
        long id = api.read(PATH, token).required("owner").asLong();
        mockMvc.perform(api.jsonPost(PATH + "/export", token, Map.of("password", "字".repeat(25))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.data").doesNotExist());
        assertThat(db.queryForObject("SELECT COUNT(*) FROM privacy_events WHERE user_id=? AND purpose='EXPORT'",
                Integer.class, id)).isZero();
    }

    @Test
    void queuedWithdrawalOverridesConsentCommittedWhileWaitingForAccountLock() throws Exception {
        String token = api.registerStudent(uniqueEmail("choice-queue"));
        long id = api.read(PATH, token).required("owner").asLong();
        var deny = Map.of("owner", id, "language", "en", "version", PrivacyLedger.VERSION, "allowed", false);
        mockMvc.perform(api.jsonPut(PATH + "/TEXT", token, deny)).andExpect(status().isOk());
        com.example.aichinese.support.ConcurrentTransactions.withRowLock(db, "users",
                new org.springframework.transaction.support.TransactionTemplate(tx), () -> {
                    db.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", Long.class, id);
                    db.update("UPDATE privacy_choices SET allowed=1 WHERE user_id=? AND purpose='TEXT'", id);
                    db.update("INSERT INTO privacy_events(user_id,purpose,policy_version,decision,language_code,recorded_at)"
                            + " VALUES (?,'TEXT',?,'ALLOW','en',UTC_TIMESTAMP(6))", id, PrivacyLedger.VERSION);
                }, () -> mockMvc.perform(api.jsonPut(PATH + "/TEXT", token, deny))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.data.choices.TEXT").value(false)).andReturn());
        assertThat(ledger.allows(id, PrivacyLedger.Purpose.TEXT)).isFalse();
        assertThat(db.queryForList("SELECT decision FROM privacy_events WHERE user_id=? AND purpose='TEXT' ORDER BY id",
                String.class, id)).containsExactly("DENY", "ALLOW", "DENY");
    }

    @Test
    void queuedExportCountsTheCommittedExportAlreadyHoldingTheAccountLock() throws Exception {
        String token = api.registerStudent(uniqueEmail("export-queue"));
        long id = api.read(PATH, token).required("owner").asLong();
        com.example.aichinese.support.ConcurrentTransactions.withRowLock(db, "users",
                new org.springframework.transaction.support.TransactionTemplate(tx), () -> {
                    db.queryForObject("SELECT id FROM users WHERE id=? FOR UPDATE", Long.class, id);
                    for (int i = 0; i < 3; i++) {
                        db.update("INSERT INTO privacy_events(user_id,purpose,policy_version,decision,language_code,recorded_at)"
                                + " VALUES (?,'EXPORT',?,'GENERATED','en',UTC_TIMESTAMP(6))", id, PrivacyLedger.VERSION);
                    }
                }, () -> mockMvc.perform(api.jsonPost(PATH + "/export", token, Map.of("password", USER_PASSWORD)))
                        .andExpect(status().isTooManyRequests()).andReturn());
        assertThat(db.queryForObject("SELECT COUNT(*) FROM privacy_events WHERE user_id=? AND purpose='EXPORT'",
                Integer.class, id)).isEqualTo(3);
    }

    @Test
    void stalePolicyCannotCreateAnAccountOrConsentEvidence() throws Exception {
        var email = uniqueEmail("obsolete");
        mockMvc.perform(api.jsonPost("/api/v1/auth/register/student", null, Map.of(
                "email", email, "fullName", "Example", "consent", true, "policyVersion", "obsolete",
                "password", USER_PASSWORD, "confirmPassword", USER_PASSWORD, "preferredLanguage", "en")))
                .andExpect(status().isConflict());
        assertThat(userRepository.findByEmailWithRoles(email)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"TEXT", "IMAGE", "SPEECH"})
    void choicesAreExplicitVersionedIdempotentAndRevocable(String key) throws Exception {
        String token = api.registerStudent(uniqueEmail("purpose"));
        var state = api.read(PATH, token);
        long owner = state.required("owner").asLong();
        var purpose = PrivacyLedger.Purpose.valueOf(key);
        assertThat(state.required("version").asString()).isEqualTo(PrivacyLedger.VERSION);
        assertThat(state.required("choices").isEmpty()).isTrue();
        assertThat(ledger.allows(owner, purpose)).isFalse();
        String route = PATH + "/" + key;
        for (var invalid : new Object[][]{{owner + 1, PrivacyLedger.VERSION}, {owner, "stale"}}) {
            mockMvc.perform(api.jsonPut(route, token, Map.of(
                    "owner", invalid[0], "language", "ms", "version", invalid[1], "allowed", true)))
                    .andExpect(status().isConflict());
            assertThat(ledger.allows(owner, purpose)).isFalse();
        }
        for (boolean yes : new boolean[]{true, true, false, false}) {
            mockMvc.perform(api.jsonPut(route, token, Map.of(
                    "owner", owner, "language", "ms", "version", PrivacyLedger.VERSION, "allowed", yes)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.choices." + key).value(yes));
            assertThat(ledger.allows(owner, purpose)).isEqualTo(yes);
            assertThat(api.read(PATH, token).required("choices").size()).isOne();
        }
        assertThat(db.queryForList("SELECT decision FROM privacy_events WHERE user_id=? AND purpose=? "
                + "AND policy_version=? AND language_code='ms' ORDER BY id", String.class,
                owner, key, PrivacyLedger.VERSION)).containsExactly("ALLOW", "DENY");
        assertThat(db.queryForObject("SELECT COUNT(*) FROM privacy_events WHERE user_id=? "
                + "AND purpose='AGE18_TERMS_NOTICE' AND policy_version=?", Long.class, owner,
                PrivacyLedger.VERSION)).isOne();
    }

    @Test
    void historyAtTheBoundaryIsCompleteAndLargerExportsAreAtomic() throws Exception {
        String email = uniqueEmail("export-boundary");
        String token = api.registerStudent(email);
        long owner = user(email).getId();
        int initial = db.queryForObject("SELECT COUNT(*) FROM privacy_events WHERE user_id=?", Integer.class, owner);
        assertThat(initial).isBetween(1, 1999);
        db.update("""
                INSERT INTO privacy_events(user_id,purpose,policy_version,decision,language_code,recorded_at)
                WITH RECURSIVE seq AS (SELECT 1 n UNION ALL SELECT n+1 FROM seq WHERE n<50)
                SELECT ?, 'TEXT', ?, 'DENY', 'en', UTC_TIMESTAMP(6) FROM seq a CROSS JOIN seq b LIMIT ?
                """, owner, PrivacyLedger.VERSION, 2000 - initial);
        String path = PATH + "/export";
        mockMvc.perform(api.jsonPost(path, token, Map.of("password", USER_PASSWORD)))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.data.profile[0].email").value(email))
                .andExpect(jsonPath("$.data.history.length()").value(2000));
        // The audit event for this successful export takes the owner's history over the limit.
        var denied = mockMvc.perform(api.jsonPost(path, token, Map.of("password", USER_PASSWORD)))
                .andExpect(status().isConflict()).andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.data").doesNotExist()).andReturn();
        assertThat(denied.getResponse().getContentAsString()).doesNotContain(email, USER_PASSWORD, "policy_version");
        assertThat(db.queryForObject("SELECT COUNT(*) FROM privacy_events WHERE user_id=?", Long.class, owner))
                .isEqualTo(2001L);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM privacy_events WHERE user_id=? AND purpose='EXPORT'",
                Long.class, owner)).isOne();
    }

    @Test
    void exportRequiresFreshPasswordSelectsOnlyCurrentOwnerAndLeavesRateLimitedEvidence() throws Exception {
        String me = uniqueEmail("owner"), other = uniqueEmail("bystander");
        String token = api.registerStudent(me);
        api.registerStudentAccount(other);
        String route = PATH + "/export";
        mockMvc.perform(api.jsonPost(route, null, Map.of("password", USER_PASSWORD))).andExpect(status().isUnauthorized());
        var refused = mockMvc.perform(api.jsonPost(route, token, Map.of("password", "Invalid123!")))
                .andExpect(status().is4xxClientError()).andReturn();
        assertThat(refused.getResponse().getContentAsString()).doesNotContain(me, other);
        long owner = user(me).getId();
        for (int i = 0; i < 3; i++) {
            var response = mockMvc.perform(api.jsonPost(route, token, Map.of(
                    "password", USER_PASSWORD, "owner", user(other).getId())))
                    .andExpect(status().isOk()).andExpect(header().string("Cache-Control", containsString("no-store")))
                    .andExpect(jsonPath("$.data.profile[0].email").value(me))
                    .andExpect(jsonPath("$.data.profile.length()").value(1)).andReturn();
            assertThat(response.getResponse().getContentAsString()).doesNotContain(
                    USER_PASSWORD, other, "password_hash", "refresh_token", "secret_ciphertext");
        }
        mockMvc.perform(api.jsonPost(route, token, Map.of("password", USER_PASSWORD)))
                .andExpect(status().isTooManyRequests());
        assertThat(db.queryForObject("SELECT COUNT(*) FROM privacy_events WHERE purpose='EXPORT' AND user_id=?",
                Long.class, owner)).isEqualTo(3);
    }
}
