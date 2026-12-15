package com.example.aichinese.security;

import java.nio.charset.StandardCharsets;
import java.util.Date;
import java.util.UUID;

import javax.crypto.SecretKey;

import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import com.example.aichinese.config.SecurityProperties;
import com.example.aichinese.entity.User;
import com.example.aichinese.util.TextUtils;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.JwtParser;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;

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
    private final SecretKey signingKey;
    private final JwtParser parser;

    public JwtService(SecurityProperties securityProperties) {
        this.securityProperties = securityProperties;
        byte[] keyBytes = securityProperties.secret().getBytes(StandardCharsets.UTF_8);
        if (keyBytes.length < MINIMUM_SECRET_BYTES) {
            throw new IllegalStateException("JWT secret is too short. Use a secret with at least 32 characters/bytes.");
        }
        this.signingKey = Keys.hmacShaKeyFor(keyBytes);
        this.parser = Jwts.parser().verifyWith(signingKey).build();
    }

    /**
     * An access token of the account's current session; {@code persistentSession} is the "Keep me signed in" choice of
     * the sign-in it belongs to, so a session that replaces it (a password change) can keep that choice, and
     * {@code sessionId} names that sign-in (its refresh-token chain), so signing out of one browser ends its tokens only.
     */
    public String generateToken(User user, boolean persistentSession, String sessionId) {
        Date now = new Date();
        Date expiry = new Date(Math.addExact(now.getTime(), securityProperties.expiration()));
        return Jwts.builder()
                .subject(user.getEmail())
                .claim(CLAIM_USER_ID, user.getId().toString())
                .claim(CLAIM_SESSION_VERSION, user.getSessionVersion())
                .claim(CLAIM_PERSISTENT_SESSION, persistentSession)
                .claim(CLAIM_SESSION_ID, sessionId)
                .id(UUID.randomUUID().toString())
                .issuedAt(now)
                .expiration(expiry)
                .signWith(signingKey)
                .compact();
    }

    /** Attach a verified token's session only to the current, enabled account it was issued to. */
    SecurityUserDetails verifiedPrincipal(Claims claims, SecurityUserDetails account) {
        try {
            Date expiration = claims.getExpiration();
            // Older access tokens still have to match the live session of this user in the JWT filter.
            String userId = claims.get(CLAIM_USER_ID, String.class);
            Long version = claims.get(CLAIM_SESSION_VERSION, Long.class);
            Boolean persistent = claims.get(CLAIM_PERSISTENT_SESSION, Boolean.class);
            String sessionId = claims.get(CLAIM_SESSION_ID, String.class);
            if (account.isEnabled() && expiration != null && expiration.after(new Date())
                    && TextUtils.sameEmail(account.getUsername(), claims.getSubject())
                    && (userId == null || userId.equals(account.getUserId().toString()))
                    && version != null && version == account.getSessionVersion()
                    && persistent != null && StringUtils.hasText(sessionId)) {
                return account.withSession(persistent, sessionId);
            }
        } catch (JwtException | IllegalArgumentException invalidClaim) {
            // A missing or wrongly typed session claim cannot authenticate a request.
        }
        return null;
    }

    /** Parses and verifies the signed token; throws {@link JwtException} or {@link IllegalArgumentException} if it is invalid. */
    Claims extractAllClaims(String token) {
        return parser.parseSignedClaims(token).getPayload();
    }
}
