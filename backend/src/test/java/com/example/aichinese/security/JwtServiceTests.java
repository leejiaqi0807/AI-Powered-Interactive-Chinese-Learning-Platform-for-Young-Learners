package com.example.aichinese.security;

import static com.example.aichinese.support.ConfigFixtures.securityProperties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.Locale;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.User;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.ExpiredJwtException;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;

/**
 * Unit coverage for {@code JwtService} - proves the 32-byte minimum length
 * guard and the {@code sessionVersion} claim that powers JWT
 * revocation on logout / password change.
 */
class JwtServiceTests {

    private static final String TEST_SECRET = "RuntimeStyleJwtSecretForTests1234567890AB";
    private static final String VALIDATION_EMAIL = "user@example.com";
    private static final String MALFORMED_TOKEN = "not-a-jwt";
    private static final String BLANK_VALUE = "   ";
    private static final String SHORT_SECRET = "too-short-secret";
    private static final long TOKEN_TTL_MS = 3_600_000L;
    private static final JwtService JWT_SERVICE = jwtService(TEST_SECRET);

    @Test
    void shouldGenerateTokenWithRuntimeStylePlainTextSecret() {
        String email = "plain-text@example.com";

        String token = JWT_SERVICE.generateToken(buildUser(email), true, "session-1");

        assertThat(JWT_SERVICE.extractAllClaims(token).getSubject()).isEqualTo(email);
        assertThat(principal(token, buildUser(email))).isNotNull();
    }

    /** The token names its browser session (sign-out of one device). */
    @Test
    void shouldNameTheBrowserSessionOfTheSignIn() {
        User user = buildUser(VALIDATION_EMAIL);
        assertThat(principal(JWT_SERVICE.generateToken(user, true, "family-42"), user).getSessionId())
                .isEqualTo("family-42");
    }

    /** Every token this service issues names its session and "Keep me signed in" choice; one without them is refused. */
    @Test
    void aTokenWithoutTheBrowserSessionClaimsIsInvalid() {
        Date expiry = new Date(System.currentTimeMillis() + TOKEN_TTL_MS);
        User user = buildUser(VALIDATION_EMAIL);
        assertThat(principal(signedToken(0L, expiry, null, null), user)).isNull();
        assertThat(principal(signedToken(0L, expiry, true, null), user)).isNull();
        assertThat(principal(signedToken(0L, expiry, true, " "), user)).isNull();
        assertThat(principal(signedToken(0L, expiry, null, "session-1"), user)).isNull();
        assertThat(principal(signedToken(0L, expiry, false, "session-1"), user)).isNotNull();
    }

    @Test
    void shouldCarryTheKeepMeSignedInChoiceOfTheSignIn() {
        User user = buildUser(VALIDATION_EMAIL);
        assertThat(principal(JWT_SERVICE.generateToken(user, false, "session-1"), user).isPersistentSession()).isFalse();
        assertThat(principal(JWT_SERVICE.generateToken(user, true, "session-1"), user).isPersistentSession()).isTrue();
    }

    @Test
    void anAddressReusedByAnotherAccountDoesNotMatchTheOriginalToken() {
        User original = buildUser(VALIDATION_EMAIL);
        original.setId(41L);
        String token = JWT_SERVICE.generateToken(original, true, "session-1");
        assertThat(JWT_SERVICE.extractAllClaims(token).get("uid")).isEqualTo("41");
        assertThat(principal(token, original)).isNotNull();

        User replacement = buildUser(VALIDATION_EMAIL);
        replacement.setId(42L);
        assertThat(principal(token, replacement)).isNull();
    }

    @Test
    void shouldRejectTokenWhenSessionVersionChanges() {
        String email = "versioned@example.com";
        User user = buildUser(email);
        user.setSessionVersion(2L);

        String token = JWT_SERVICE.generateToken(user, true, "session-1");

        assertThat(principal(token, user)).isNotNull();
        user.setSessionVersion(3L);
        assertThat(principal(token, user)).isNull();
    }

    @Test
    void disabledAccountCannotUseAnOtherwiseCurrentToken() {
        User user = buildUser(VALIDATION_EMAIL);
        String token = JWT_SERVICE.generateToken(user, true, "session-1");
        user.setActive(false);
        assertThat(principal(token, user)).isNull();
    }

    @Test
    void shouldRejectShortSecretsWithClearMessage() {
        assertThatThrownBy(() -> jwtService(SHORT_SECRET))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("JWT secret is too short");
    }

    @Test
    void shouldRejectMalformedOrBlankTokensDuringParsing() {
        assertThatThrownBy(() -> JWT_SERVICE.extractAllClaims(MALFORMED_TOKEN)).isInstanceOf(JwtException.class);
        assertThatThrownBy(() -> JWT_SERVICE.extractAllClaims(BLANK_VALUE))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void shouldRejectInvalidSessionVersionClaimType() {
        // A fractional version must not be rounded down to the account's current version.
        for (Object version : new Object[]{"not-a-number", 0.5}) {
            String token = signedToken(version, new Date(System.currentTimeMillis() + TOKEN_TTL_MS));
            assertThat(principal(token, buildUser(VALIDATION_EMAIL))).isNull();
        }
    }

    @Test
    void browserSessionClaimsRequireTheirDeclaredTypes() {
        Date expiry = new Date(System.currentTimeMillis() + TOKEN_TTL_MS);
        User user = buildUser(VALIDATION_EMAIL);
        assertThat(principal(signedToken(0L, expiry, "false", "session-1"), user)).isNull();
        assertThat(principal(signedToken(0L, expiry, true, 42), user)).isNull();
    }

    @Test
    void shouldRejectMissingSessionVersion() {
        String token = signedToken(null, new Date(System.currentTimeMillis() + TOKEN_TTL_MS));

        assertThat(principal(token, buildUser(VALIDATION_EMAIL))).isNull();
    }

    @Test
    void shouldRejectTokenSignedWithAnotherKey() {
        JwtService otherKey = jwtService("AnotherRuntimeStyleJwtSecretForTests12345");
        String token = otherKey.generateToken(buildUser(VALIDATION_EMAIL), true, "session-1");

        assertThatThrownBy(() -> JWT_SERVICE.extractAllClaims(token)).isInstanceOf(JwtException.class);
    }

    @Test
    void shouldSetTokenExpiryFromTheConfiguredTimeToLive() {
        // Proposal Table 6.2 "JWT expiration": the token expires the configured TTL after it was issued.
        // Rejection of an expired token is pinned by shouldRejectTokenWhoseExpiryIsInThePast, so no waiting.
        long ttlMs = 90_000L;
        JwtService jwtService = new JwtService(securityProperties(TEST_SECRET, ttlMs, false));

        Claims claims = jwtService.extractAllClaims(jwtService.generateToken(buildUser("short-ttl@example.com"), true, "session-1"));

        assertThat(claims.getExpiration().getTime() - claims.getIssuedAt().getTime()).isEqualTo(ttlMs);
    }

    @Test
    void shouldRejectTokenWhoseExpiryIsInThePast() {
        String expired = signedToken(0L, new Date(System.currentTimeMillis() - 60_000L));

        assertThatThrownBy(() -> JWT_SERVICE.extractAllClaims(expired)).isInstanceOf(ExpiredJwtException.class);
    }

    @Test
    void shouldValidateSubjectCaseInsensitivelyAndRejectDifferentEmail() {
        String token = JWT_SERVICE.generateToken(buildUser(VALIDATION_EMAIL), true, "session-1");
        assertThat(principal(token, buildUser(VALIDATION_EMAIL.toUpperCase(Locale.ROOT)))).isNotNull();
        assertThat(principal(token, buildUser("other@example.com"))).isNull();
    }

    @Test
    void shouldRejectSignedTokenWithoutExpirationClaimAndExpiredClaimsDirectly() {
        String withoutExp = signedToken(0L, null);
        Claims parsedWithoutExp = JWT_SERVICE.extractAllClaims(withoutExp);

        assertThat(parsedWithoutExp.getExpiration()).isNull();
        SecurityUserDetails account = new SecurityUserDetails(buildUser(VALIDATION_EMAIL));
        assertThat(JWT_SERVICE.verifiedPrincipal(parsedWithoutExp, account)).isNull();

        Claims expiredClaims = Jwts.claims()
                .subject(VALIDATION_EMAIL)
                .add("sessionVersion", 0L)
                .add("persistent", true)
                .add("sid", "session-1")
                .expiration(new Date(System.currentTimeMillis() - 60_000L))
                .build();
        assertThat(JWT_SERVICE.verifiedPrincipal(expiredClaims, account)).isNull();
    }

    private static SecurityUserDetails principal(String token, User user) {
        return JWT_SERVICE.verifiedPrincipal(JWT_SERVICE.extractAllClaims(token), new SecurityUserDetails(user));
    }

    private static JwtService jwtService(String secret) {
        return new JwtService(securityProperties(secret, TOKEN_TTL_MS, false));
    }

    /** A token validly signed with the test secret, with values {@link JwtService} itself would never issue. */
    private static String signedToken(Object sessionVersion, Date expiry) {
        return signedToken(sessionVersion, expiry, true, "session-1");
    }

    private static String signedToken(Object sessionVersion, Date expiry, Object persistent, Object sessionId) {
        return Jwts.builder()
                .subject(VALIDATION_EMAIL)
                .claim("sessionVersion", sessionVersion)
                .claim("persistent", persistent)
                .claim("sid", sessionId)
                .expiration(expiry)
                .signWith(Keys.hmacShaKeyFor(TEST_SECRET.getBytes(StandardCharsets.UTF_8)))
                .compact();
    }

    private User buildUser(String email) {
        User user = new User();
        user.setId(1L);
        user.setEmail(email);
        user.setSessionVersion(0L);
        return user;
    }
}
