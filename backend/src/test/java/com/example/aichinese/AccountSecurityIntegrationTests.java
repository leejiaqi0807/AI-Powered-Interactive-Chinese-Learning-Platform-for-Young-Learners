package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.NEW_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.fromRemoteAddress;
import static com.example.aichinese.support.LearningApiTestClient.issuedRefreshCookie;
import static com.example.aichinese.support.LearningApiTestClient.nextClientIp;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.Date;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.User;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.WithEmailDelivery;

import com.example.aichinese.support.AccessTokenFixture;
import com.nimbusds.jwt.JWTClaimsSet;
import jakarta.servlet.http.Cookie;

/**
 * Account security (FRAUTH07/08, Proposal Table 6.2): profile update, change password with session revocation,
 * BCrypt hashing, no-store responses, expired JWT rejection and the reset-password rate limit.
 */
@WithEmailDelivery
class AccountSecurityIntegrationTests extends ApiIntegrationTest {

    private static final String NO_STORE = "no-cache, no-store, max-age=0, must-revalidate";
    private static final String BCRYPT_PATTERN = "^\\$2[aby]\\$(1[0-9]|[2-3][0-9])\\$[./A-Za-z0-9]{53}$";
    private static final String PROFILE_PATH = "/api/v1/users/me/profile";

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Value("${app.security.jwt.secret}")
    private String jwtSecret;

    @Test
    void repeatedProfileSaveReportsCurrentValuesAndAuditsOnlyAnActualChange() throws Exception {
        String email = uniqueEmail("profile-retry");
        String token = api.registerStudent(email);
        String requestId = UUID.randomUUID().toString();
        Map<String, String> change = Map.of("preferredLanguage", "ms");
        var requestIdResponse = mockMvc.perform(api.jsonPut(PROFILE_PATH, token, change).header("X-Request-Id", requestId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.preferredLanguage").value("ms")).andReturn().getResponse().getHeader("X-Request-Id");
        assertThat(requestIdResponse).isNotBlank().isNotEqualTo(requestId);
        assertThat(auditForRequest(requestIdResponse, "PROFILE_UPDATED")).isPresent();

        String repeatId = UUID.randomUUID().toString();
        var repeatIdResponse = mockMvc.perform(api.jsonPut(PROFILE_PATH, token, change).header("X-Request-Id", repeatId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.preferredLanguage").value("ms")).andReturn().getResponse().getHeader("X-Request-Id");
        assertThat(repeatIdResponse).isNotBlank().isNotEqualTo(repeatId);
        assertThat(auditForRequest(repeatIdResponse, "PROFILE_UPDATED")).isEmpty();
    }

    @Test
    void profileUpdateStripsTheNameAndRefusesABlankNameOrAnUnknownLanguage() throws Exception {
        String email = uniqueEmail("profile-update");
        String token = api.registerStudent(email);
        jdbc.update("update student_profiles set total_points = 75 where user_id = ?", user(email).getId());

        mockMvc.perform(api.jsonPut(PROFILE_PATH, token, Map.of(
                        "displayName", " \u00a0Mei Ling\u202f ",
                        "preferredLanguage", "zh-CN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fullName").value("Mei Ling"))
                .andExpect(jsonPath("$.data.studentProfile.totalPoints").value(75))
                .andExpect(jsonPath("$.data.preferredLanguage").value("zh-CN"));
        mockMvc.perform(api.jsonPut(PROFILE_PATH, token, Map.of(
                        "displayName", "\u00a0\ufeff", "preferredLanguage", "zh-CN")))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.jsonPut(PROFILE_PATH, token, Map.of(
                        "displayName", "Mei Ling",
                        "preferredLanguage", "fr")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.success").value(false));

        mockMvc.perform(api.authGet("/api/v1/auth/me", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fullName").value("Mei Ling"))
                .andExpect(jsonPath("$.data.preferredLanguage").value("zh-CN"));
    }

    @Test
    void passwordChangeRevokesOtherSessionsAndKeepsBcryptHashes() throws Exception {
        String email = uniqueEmail("password-change");
        String firstSession = api.registerStudent(email);
        MvcResult secondLogin = mockMvc.perform(api.loginRequest(email, USER_PASSWORD))
                .andExpect(status().isOk())
                .andReturn();
        String secondSession = api.data(secondLogin).path("token").asString();
        Cookie secondRefreshCookie = issuedRefreshCookie(secondLogin);
        User user = user(email);
        // Proposal Table 6.2 "bcrypt": BCrypt format with the configured cost and a matching raw password.
        assertThat(user.getPasswordHash()).matches(BCRYPT_PATTERN).startsWith("$2a$12$");
        assertThat(passwordEncoder.matches(USER_PASSWORD, user.getPasswordHash())).isTrue();

        mockMvc.perform(api.changePasswordRequest(firstSession, "WrongPassword1!", NEW_PASSWORD, NEW_PASSWORD))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Current password is incorrect."));
        mockMvc.perform(api.changePasswordRequest(firstSession, USER_PASSWORD, "short", "short"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.changePasswordRequest(firstSession, USER_PASSWORD, NEW_PASSWORD, "Different789!"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Confirm password does not match."));

        MvcResult changed = mockMvc.perform(api.changePasswordRequest(firstSession, USER_PASSWORD, NEW_PASSWORD, NEW_PASSWORD))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Password changed successfully. Other sessions have been signed out."))
                .andExpect(header().exists(HttpHeaders.SET_COOKIE))
                .andReturn();
        String freshToken = api.data(changed).path("token").asString();

        // Session revocation: both older tokens stop working, the fresh one works.
        mockMvc.perform(api.authGet("/api/v1/auth/me", firstSession)).andExpect(status().isUnauthorized());
        mockMvc.perform(api.authGet("/api/v1/auth/me", secondSession)).andExpect(status().isUnauthorized());
        mockMvc.perform(api.authGet("/api/v1/auth/me", freshToken)).andExpect(status().isOk());
        // SDD 3.4 / T33: the other session's refresh token is revoked as well; presenting it is refused without
        // signing out the fresh session.
        mockMvc.perform(post("/api/v1/auth/refresh").cookie(secondRefreshCookie))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(api.authGet("/api/v1/auth/me", freshToken)).andExpect(status().isOk());

        mockMvc.perform(api.loginRequest(email, USER_PASSWORD))
                .andExpect(status().isUnauthorized());
        assertThat(api.login(email, NEW_PASSWORD)).isNotBlank();
        User updated = user(email);
        assertThat(updated.getPasswordHash()).matches(BCRYPT_PATTERN);
        assertThat(passwordEncoder.matches(NEW_PASSWORD, updated.getPasswordHash())).isTrue();
        assertThat(auditEntriesAbout("User", updated.getId())).extracting(AuditLog::getActionType).contains("PASSWORD_CHANGED");
    }

    @Test
    void signInAndAccountResponsesSendNoStoreExactlyOnce() throws Exception {
        String email = uniqueEmail("no-store-account");
        String token = api.registerStudent(email);

        mockMvc.perform(api.loginRequest(email, USER_PASSWORD))
                .andExpect(status().isOk())
                .andExpect(header().stringValues(HttpHeaders.CACHE_CONTROL, NO_STORE));
        mockMvc.perform(api.jsonPut(PROFILE_PATH, token, Map.of(
                        "displayName", "No Store", "preferredLanguage", "en")))
                .andExpect(status().isOk())
                .andExpect(header().stringValues(HttpHeaders.CACHE_CONTROL, NO_STORE));
        mockMvc.perform(api.changePasswordRequest(token, USER_PASSWORD, NEW_PASSWORD, NEW_PASSWORD))
                .andExpect(status().isOk())
                .andExpect(header().stringValues(HttpHeaders.CACHE_CONTROL, NO_STORE));
    }

    @Test
    void passwordChangeLockoutIsAuditedAlthoughTheRequestIsRejected() throws Exception {
        String token = api.registerStudent(uniqueEmail("change-lockout"));
        String requestId = UUID.randomUUID().toString();

        // FRAUTH05 / FRAUTH08: wrong current passwords are limited like sign-in; the fifth one starts the lockout.
        String lastRequestId = null;
        for (int attempt = 1; attempt <= 5; attempt++) {
            lastRequestId = mockMvc.perform(api.changePasswordRequest(token, "WrongPassword1!", NEW_PASSWORD, NEW_PASSWORD)
                            .header("X-Request-Id", requestId + "-" + attempt))
                    .andExpect(status().isBadRequest()).andReturn().getResponse().getHeader("X-Request-Id");
            assertThat(lastRequestId).isNotBlank().isNotEqualTo(requestId + "-" + attempt);
        }
        mockMvc.perform(api.changePasswordRequest(token, "WrongPassword1!", NEW_PASSWORD, NEW_PASSWORD))
                .andExpect(status().isTooManyRequests());

        assertThat(auditForRequest(lastRequestId, "LOGIN_LOCKOUT")).isPresent();
    }

    @Test
    void emailChangeLockoutIsAuditedLikePasswordChange() throws Exception {
        String token = api.registerStudent(uniqueEmail("email-change-lockout"));
        String clientIp = nextClientIp();
        String requestId = UUID.randomUUID().toString();
        Map<String, String> wrongPassword = Map.of(
                "newEmail", uniqueEmail("email-change-lockout-new"), "currentPassword", "WrongPassword1!");

        String lastRequestId = null;
        for (int attempt = 1; attempt <= 5; attempt++) {
            lastRequestId = mockMvc.perform(api.jsonPost("/api/v1/users/me/email-change", token, wrongPassword)
                            .with(fromRemoteAddress(clientIp))
                            .header("X-Request-Id", requestId + "-" + attempt))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Current password is incorrect.")).andReturn().getResponse().getHeader("X-Request-Id");
            assertThat(lastRequestId).isNotBlank().isNotEqualTo(requestId + "-" + attempt);
        }
        mockMvc.perform(api.jsonPost("/api/v1/users/me/email-change", token, wrongPassword)
                        .with(fromRemoteAddress(clientIp)))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));

        assertThat(auditForRequest(lastRequestId, "LOGIN_LOCKOUT")).isPresent();
    }

    @Test
    void adminsCanAlsoManageTheirAccount() throws Exception {
        String adminToken = api.adminToken();
        String originalName = api.read("/api/v1/auth/me", adminToken).path("fullName").asString();
        try {
            mockMvc.perform(api.jsonPut(PROFILE_PATH, adminToken, Map.of("displayName", "Platform Admin")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.fullName").value("Platform Admin"));
        } finally {
            mockMvc.perform(api.jsonPut(PROFILE_PATH, adminToken, Map.of("displayName", originalName)))
                    .andExpect(status().isOk());
        }
    }

    private JWTClaimsSet.Builder signedToken(User user) {
        return new JWTClaimsSet.Builder()
                .subject(user.getEmail())
                .claim("uid", user.getId().toString())
                .claim("sessionVersion", user.getSessionVersion())
                .jwtID(UUID.randomUUID().toString());
    }

    @Test
    void aBearerTokenThatNamesNoBrowserSessionIsRejected() throws Exception {
        String email = uniqueEmail("no-session");
        api.registerStudentAccount(email);
        User user = user(email);
        Date now = new Date();
        // Signed with the real key, current session version and not expired, but without the session claims.
        String withoutSession = AccessTokenFixture.sign(signedToken(user)
                .issueTime(now)
                .expirationTime(new Date(now.getTime() + 60_000L)), jwtSecret);

        mockMvc.perform(api.authGet("/api/v1/auth/me", withoutSession))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.message").value("Your session has expired. Please sign in again to continue."));
    }

    @Test
    void aSignedTokenStillNeedsALiveSessionOwnedByTheSameAccount() throws Exception {
        String email = uniqueEmail("signed-session");
        api.registerStudentAccount(email);
        User owner = user(email);
        String sessionId = refreshTokenService.issue(owner, true).sessionId();
        String other = uniqueEmail("other-session");
        api.registerStudentAccount(other);
        Date expires = new Date(System.currentTimeMillis() + 60_000L);
        String original = AccessTokenFixture.sign(signedToken(owner).claim("sid", sessionId).claim("persistent", true)
                .expirationTime(expires), jwtSecret);
        String mismatch = AccessTokenFixture.sign(signedToken(user(other)).claim("sid", sessionId).claim("persistent", true)
                .expirationTime(expires), jwtSecret);
        mockMvc.perform(api.authGet("/api/v1/auth/me", original)).andExpect(status().isOk());
        mockMvc.perform(api.authGet("/api/v1/auth/me", mismatch)).andExpect(status().isUnauthorized());
        LocalDateTime now = LocalDateTime.now();
        assertThat(jdbc.update("update refresh_tokens set created_at = ?, expires_at = ? where user_id = ? and family_id = ?",
                Timestamp.valueOf(now.minusDays(1)), Timestamp.valueOf(now.minusHours(1)), owner.getId(), sessionId))
                .isOne();
        mockMvc.perform(api.authGet("/api/v1/auth/me", original)).andExpect(status().isUnauthorized());
    }

    @Test
    void expiredBearerTokenIsRejectedWithUnauthorized() throws Exception {
        String email = uniqueEmail("expired-token");
        api.registerStudentAccount(email);
        User user = user(email);
        Date past = new Date(System.currentTimeMillis() - 120_000L);
        String expired = AccessTokenFixture.sign(signedToken(user)
                .claim("sid", refreshTokenService.issue(user, true).sessionId())
                .claim("persistent", true)
                .issueTime(new Date(past.getTime() - 60_000L))
                .expirationTime(past), jwtSecret);

        mockMvc.perform(api.authGet("/api/v1/auth/me", expired))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("Your session has expired. Please sign in again to continue."));
        // Without any token nothing expired: the answer asks the visitor to sign in.
        mockMvc.perform(get("/api/v1/auth/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.message").value("Please sign in to continue."));
    }

    @Test
    void resetPasswordIsRateLimitedPerClientIpLikeForgotPassword() throws Exception {
        String clientIp = nextClientIp();
        for (int attempt = 0; attempt < 10; attempt++) {
            mockMvc.perform(unknownTokenReset(clientIp)).andExpect(status().isBadRequest());
        }
        mockMvc.perform(unknownTokenReset(clientIp))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.success").value(false));
    }

    /** A reset with a token nobody was sent, from {@code clientIp}. */
    private MockHttpServletRequestBuilder unknownTokenReset(String clientIp) throws Exception {
        return api.jsonPost("/api/v1/auth/reset-password", null, Map.of(
                        "token", "not-a-real-token-" + UUID.randomUUID(),
                        "password", NEW_PASSWORD,
                        "confirmPassword", NEW_PASSWORD))
                .with(fromRemoteAddress(clientIp));
    }
}
