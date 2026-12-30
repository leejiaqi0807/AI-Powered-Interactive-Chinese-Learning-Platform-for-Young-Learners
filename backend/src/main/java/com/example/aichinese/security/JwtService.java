package com.example.aichinese.security;

import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.time.LocalDateTime;
import java.util.Date;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import com.example.aichinese.config.SecurityProperties;
import com.example.aichinese.entity.User;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.service.account.AccountGuards;
import com.example.aichinese.util.TextUtils;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.crypto.MACVerifier;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;

@Service
public class JwtService {

    private static final int MINIMUM_SECRET_BYTES = 32;
    /** Stable across mailbox changes. A string keeps every BIGINT digit in the browser. */
    private static final String CLAIM_USER_ID = "uid";
    private static final String CLAIM_SESSION_VERSION = "sessionVersion";
    /** Whether the sign-in behind the token chose "Keep me signed in" (its refresh cookie outlives the browser). */
    private static final String CLAIM_PERSISTENT_SESSION = "persistent";
    /** The browser session (the sign-in's refresh-token rotation chain) the token belongs to. */
    private static final String CLAIM_SESSION_ID = "sid";

    private final SecurityProperties securityProperties;
    private final UserRepository users;
    private final JWSAlgorithm algorithm;
    private final MACSigner signer;
    private final MACVerifier verifier;

    public JwtService(SecurityProperties securityProperties, UserRepository users) {
        this.securityProperties = securityProperties;
        this.users = users;
        byte[] keyBytes = securityProperties.secret().getBytes(StandardCharsets.UTF_8);
        if (keyBytes.length < MINIMUM_SECRET_BYTES) {
            throw new IllegalStateException("JWT secret is too short. Use a secret with at least 32 characters/bytes.");
        }
        // Preserve the former issuer's mapping from the UTF-8 key length. Never negotiate from the header.
        algorithm = keyBytes.length >= 64 ? JWSAlgorithm.HS512
                : keyBytes.length >= 48 ? JWSAlgorithm.HS384 : JWSAlgorithm.HS256;
        try {
            signer = new MACSigner(keyBytes);
            verifier = new MACVerifier(keyBytes);
        } catch (JOSEException invalidKey) {
            throw new IllegalStateException("Cannot initialise access token signing", invalidKey);
        }
    }

    /**
     * An access token of the account's current session; {@code persistentSession} is the "Keep me signed in" choice of
     * the sign-in it belongs to, so a session that replaces it (a password change) can keep that choice, and
     * {@code sessionId} names that sign-in (its refresh-token chain), so signing out of one browser ends its tokens only.
     */
    public String generateToken(User user, boolean persistentSession, String sessionId) {
        Date now = new Date();
        Date expiry = new Date(Math.addExact(now.getTime(), securityProperties.expiration()));
        var claims = new JWTClaimsSet.Builder()
                .subject(user.getEmail())
                .claim(CLAIM_USER_ID, user.getId().toString())
                .claim(CLAIM_SESSION_VERSION, user.getSessionVersion())
                .claim(CLAIM_PERSISTENT_SESSION, persistentSession)
                .claim(CLAIM_SESSION_ID, sessionId)
                .jwtID(UUID.randomUUID().toString())
                .issueTime(now)
                .expirationTime(expiry)
                .build();
        var jwt = new SignedJWT(new JWSHeader(algorithm), claims);
        try {
            jwt.sign(signer);
            return jwt.serialize();
        } catch (JOSEException failure) {
            throw new IllegalStateException("Cannot issue access token", failure);
        }
    }

    /** Attach a verified token's session only to the current, enabled account it was issued to. */
    SecurityUserDetails verifiedPrincipal(JWTClaimsSet claims) {
        String email = TextUtils.normalizeEmail(claims.getSubject());
        Date expiration = claims.getExpirationTime();
        // In particular, do not let a fractional session version be coerced to a valid integer.
        if (!(claims.getClaim(CLAIM_USER_ID) instanceof String userId)
                || !(claims.getClaim(CLAIM_SESSION_VERSION) instanceof Long version)
                || !(claims.getClaim(CLAIM_PERSISTENT_SESSION) instanceof Boolean persistent)
                || !(claims.getClaim(CLAIM_SESSION_ID) instanceof String sessionId)
                || !StringUtils.hasText(email) || !StringUtils.hasText(userId)
                || !StringUtils.hasText(sessionId) || expiration == null) {
            return null;
        }
        User user = users.findSessionAccount(email, sessionId, LocalDateTime.now()).orElse(null);
        if (user == null || !AccountGuards.isAvailable(user) || !expiration.after(new Date())
                || version != user.getSessionVersion() || !TextUtils.sameEmail(email, user.getEmail())
                || !user.getId().toString().equals(userId)) {
            return null;
        }
        return new SecurityUserDetails(user, persistent, sessionId);
    }

    /** Accept only the compact signed form emitted by this service. Never parse encrypted or compressed content. */
    JWTClaimsSet extractAllClaims(String token) {
        if (!StringUtils.hasText(token)) throw new IllegalArgumentException("Missing access token");
        if (token.length() > 4096 || token.chars().filter(c -> c == '.').count() != 2) {
            throw new IllegalArgumentException("Unsupported access token format");
        }
        try {
            SignedJWT jwt = SignedJWT.parse(token);
            if (!algorithm.equals(jwt.getHeader().getAlgorithm())
                    || !jwt.getHeader().getIncludedParams().equals(Set.of("alg"))
                    || !jwt.verify(verifier)) {
                throw new IllegalArgumentException("Invalid access token");
            }
            JWTClaimsSet claims = jwt.getJWTClaimsSet();
            Date now = new Date();
            if (claims.getExpirationTime() != null && !claims.getExpirationTime().after(now)) {
                throw new IllegalArgumentException("Expired access token");
            }
            if (claims.getNotBeforeTime() != null && claims.getNotBeforeTime().after(now)) {
                throw new IllegalArgumentException("Access token not yet valid");
            }
            return claims;
        } catch (ParseException | JOSEException invalid) {
            throw new IllegalArgumentException("Invalid access token");
        }
    }
}
