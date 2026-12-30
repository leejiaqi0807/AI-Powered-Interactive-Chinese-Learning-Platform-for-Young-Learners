package com.example.aichinese.security;

import static com.example.aichinese.support.ConfigFixtures.securityProperties;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.Date;
import java.util.Locale;
import java.util.Optional;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.User;
import com.example.aichinese.repository.UserRepository;

import com.example.aichinese.support.AccessTokenFixture;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * Unit coverage for {@code JwtService}: the 32-byte minimum length of the secret, and a token that only counts for the
 * account, the session version (a password change ends every session) and the browser session (a sign-out ends one) it
 * was issued for.
 */
class JwtServiceTests {

    private static final String TEST_SECRET = "RuntimeStyleJwtSecretForTests1234567890AB";
    private static final String VALIDATION_EMAIL = "user@example.com";
    private static final String MALFORMED_TOKEN = "not-a-jwt";
    private static final String BLANK_VALUE = "   ";
    private static final String SHORT_SECRET = "too-short-secret";
    private static final long TOKEN_TTL_MS = 3_600_000L;

    private final UserRepository users = mock(UserRepository.class);
    private final JwtService service = jwtService(TEST_SECRET);

    @Test
    void shouldGenerateTokenWithRuntimeStylePlainTextSecret() {
        String email = "plain-text@example.com";

        String token = service.generateToken(buildUser(email), true, "session-1");

        assertThat(service.extractAllClaims(token).getSubject()).isEqualTo(email);
        assertThat(principal(token, buildUser(email))).isNotNull();
    }

    /** The token names its browser session (sign-out of one device). */
    @Test
    void shouldNameTheBrowserSessionOfTheSignIn() {
        User user = buildUser(VALIDATION_EMAIL);
        assertThat(principal(service.generateToken(user, true, "family-42"), user).getSessionId())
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
        assertThat(principal(service.generateToken(user, false, "session-1"), user).isPersistentSession()).isFalse();
        assertThat(principal(service.generateToken(user, true, "session-1"), user).isPersistentSession()).isTrue();
    }

    @Test
    void anAddressReusedByAnotherAccountDoesNotMatchTheOriginalToken() {
        User original = buildUser(VALIDATION_EMAIL);
        original.setId(41L);
        String token = service.generateToken(original, true, "session-1");
        assertThat(service.extractAllClaims(token).getClaim("uid")).isEqualTo("41");
        assertThat(principal(token, original)).isNotNull();

        User replacement = buildUser(VALIDATION_EMAIL);
        replacement.setId(42L);
        assertThat(principal(token, replacement)).isNull();
    }

    @Test
    void aTokenWithoutTheAccountIdIsInvalid() {
        JWTClaimsSet claims = new JWTClaimsSet.Builder()
                .subject(VALIDATION_EMAIL)
                .claim("sessionVersion", 0L)
                .claim("persistent", true)
                .claim("sid", "session-1")
                .expirationTime(new Date(System.currentTimeMillis() + TOKEN_TTL_MS))
                .build();
        assertThat(service.verifiedPrincipal(claims)).isNull();
        verifyNoInteractions(users);
    }

    @Test
    void shouldRejectTokenWhenSessionVersionChanges() {
        String email = "versioned@example.com";
        User user = buildUser(email);
        user.setSessionVersion(2L);

        String token = service.generateToken(user, true, "session-1");

        assertThat(principal(token, user)).isNotNull();
        user.setSessionVersion(3L);
        assertThat(principal(token, user)).isNull();
    }

    @Test
    void disabledAccountCannotUseAnOtherwiseCurrentToken() {
        User user = buildUser(VALIDATION_EMAIL);
        String token = service.generateToken(user, true, "session-1");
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
        assertThatThrownBy(() -> service.extractAllClaims(MALFORMED_TOKEN)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.extractAllClaims(BLANK_VALUE))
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

        assertThatThrownBy(() -> service.extractAllClaims(token)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void shouldSetTokenExpiryFromTheConfiguredTimeToLive() {
        // Proposal Table 6.2 "JWT expiration": the token expires the configured TTL after it was issued.
        // Rejection of an expired token is pinned by shouldRejectTokenWhoseExpiryIsInThePast, so no waiting.
        long ttlMs = 90_000L;
        JwtService jwtService = new JwtService(securityProperties(TEST_SECRET, ttlMs, false), users);

        JWTClaimsSet claims = jwtService.extractAllClaims(jwtService.generateToken(buildUser("short-ttl@example.com"), true, "session-1"));

        assertThat(claims.getExpirationTime().getTime() - claims.getIssueTime().getTime()).isEqualTo(ttlMs);
    }

    @Test
    void shouldRejectTokenWhoseExpiryIsInThePast() {
        String expired = signedToken(0L, new Date(System.currentTimeMillis() - 60_000L));

        assertThatThrownBy(() -> service.extractAllClaims(expired)).isInstanceOf(IllegalArgumentException.class).hasMessage("Expired access token");
    }

    @Test
    void shouldValidateSubjectCaseInsensitivelyAndRejectDifferentEmail() {
        String token = service.generateToken(buildUser(VALIDATION_EMAIL), true, "session-1");
        assertThat(principal(token, buildUser(VALIDATION_EMAIL.toUpperCase(Locale.ROOT)))).isNotNull();
        assertThat(principal(token, buildUser("other@example.com"))).isNull();
    }

    @Test
    void shouldRejectSignedTokenWithoutExpirationClaimAndExpiredClaimsDirectly() {
        String withoutExp = signedToken(0L, null);
        JWTClaimsSet parsedWithoutExp = service.extractAllClaims(withoutExp);

        assertThat(parsedWithoutExp.getExpirationTime()).isNull();
        when(users.findSessionAccount(anyString(), anyString(), any())).thenReturn(Optional.of(buildUser(VALIDATION_EMAIL)));
        assertThat(service.verifiedPrincipal(parsedWithoutExp)).isNull();

        JWTClaimsSet expiredClaims = new JWTClaimsSet.Builder()
                .subject(VALIDATION_EMAIL)
                .claim("uid", "1")
                .claim("sessionVersion", 0L)
                .claim("persistent", true)
                .claim("sid", "session-1")
                .expirationTime(new Date(System.currentTimeMillis() - 60_000L))
                .build();
        assertThat(service.verifiedPrincipal(expiredClaims)).isNull();
    }

    @Test
    void resolvesTheNormalizedMailboxAndExactBrowserInOneLookup() {
        User user = buildUser(VALIDATION_EMAIL);
        when(users.findSessionAccount(eq(VALIDATION_EMAIL), eq("browser"), any())).thenReturn(Optional.of(user));
        String address = "\u3000" + VALIDATION_EMAIL.toUpperCase(Locale.ROOT) + "\u3000";
        String token = service.generateToken(buildUser(address), true, "browser");
        assertThat(service.verifiedPrincipal(service.extractAllClaims(token)).getUserId()).isEqualTo(user.getId());
        String other = service.generateToken(user, true, "other");
        assertThat(service.verifiedPrincipal(service.extractAllClaims(other))).isNull();
    }

    @Test
    void rejectsBlankMailboxOrMissingSessionBeforeLookingUpTheAccount() {
        String token = service.generateToken(buildUser("\u3000"), true, "browser");
        assertThat(service.verifiedPrincipal(service.extractAllClaims(token))).isNull();
        String incomplete = signedToken(0L, new Date(System.currentTimeMillis() + TOKEN_TTL_MS), true, null);
        assertThat(service.verifiedPrincipal(service.extractAllClaims(incomplete))).isNull();
        verifyNoInteractions(users);
    }

    private SecurityUserDetails principal(String token, User user) {
        when(users.findSessionAccount(anyString(), anyString(), any())).thenReturn(Optional.of(user));
        return service.verifiedPrincipal(service.extractAllClaims(token));
    }

    private JwtService jwtService(String secret) {
        return new JwtService(securityProperties(secret, TOKEN_TTL_MS, false), users);
    }

    /** A token validly signed with the test secret, with values {@link JwtService} itself would never issue. */
    @Test
    void acceptsOnlyBoundedUncompressedSignedAccessTokens() {
        for (String unsupported : java.util.List.of("one.two.three.four.five", "a.b." + "x".repeat(4096))) {
            assertThatThrownBy(() -> service.extractAllClaims(unsupported))
                    .isInstanceOf(IllegalArgumentException.class).hasMessage("Unsupported access token format");
        }
        String compressed = AccessTokenFixture.sign(new JWTClaimsSet.Builder().subject(VALIDATION_EMAIL),
                TEST_SECRET, JWSAlgorithm.HS256, true);
        assertThatThrownBy(() -> service.extractAllClaims(compressed))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("Invalid access token");
    }

    @ParameterizedTest
    @CsvSource({"32, HS256", "47, HS256", "48, HS384", "63, HS384", "64, HS512", "96, HS512"})
    void preservesIssuerAlgorithmAndCompleteSessionAtKeyLengthBoundaries(int bytes, String expected) throws Exception {
        String key = "x".repeat(bytes);
        JwtService issuer = jwtService(key);
        User user = buildUser(VALIDATION_EMAIL);
        user.setSessionVersion(4294967297L);
        user.setId(Long.MAX_VALUE);
        String encoded = issuer.generateToken(user, true, "browser");
        SignedJWT token = SignedJWT.parse(encoded);
        assertThat(token.getHeader().getAlgorithm().getName()).isEqualTo(expected);
        assertThat(token.getJWTClaimsSet().getJWTID()).isNotBlank();
        when(users.findSessionAccount(eq(VALIDATION_EMAIL), eq("browser"), any())).thenReturn(Optional.of(user));
        var principal = issuer.verifiedPrincipal(issuer.extractAllClaims(encoded));
        assertThat(principal.getUserId()).isEqualTo(Long.MAX_VALUE);
        assertThat(principal.getSessionId()).isEqualTo("browser");
        assertThat(principal.isPersistentSession()).isTrue();
    }

    @Test
    void rejectsDifferentAlgorithmAndFutureActivationBeforeAccountLookup() {
        String longSecret = "x".repeat(64);
        String wrongAlgorithm = AccessTokenFixture.sign(new JWTClaimsSet.Builder().subject(VALIDATION_EMAIL),
                longSecret, JWSAlgorithm.HS256, false);
        assertThatThrownBy(() -> jwtService(longSecret).extractAllClaims(wrongAlgorithm))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("Invalid access token");
        String future = AccessTokenFixture.sign(new JWTClaimsSet.Builder()
                .notBeforeTime(new Date(System.currentTimeMillis() + TOKEN_TTL_MS)), TEST_SECRET);
        assertThatThrownBy(() -> service.extractAllClaims(future))
                .isInstanceOf(IllegalArgumentException.class).hasMessage("Access token not yet valid");
        verifyNoInteractions(users);
    }

    private static String signedToken(Object sessionVersion, Date expiry) {
        return signedToken(sessionVersion, expiry, true, "session-1");
    }

    private static String signedToken(Object sessionVersion, Date expiry, Object persistent, Object sessionId) {
        return AccessTokenFixture.sign(new JWTClaimsSet.Builder()
                .subject(VALIDATION_EMAIL)
                .claim("uid", "1")
                .claim("sessionVersion", sessionVersion)
                .claim("persistent", persistent)
                .claim("sid", sessionId)
                .expirationTime(expiry), TEST_SECRET);
    }

    private User buildUser(String email) {
        User user = new User();
        user.setId(1L);
        user.setEmail(email);
        user.setSessionVersion(0L);
        return user;
    }
}
