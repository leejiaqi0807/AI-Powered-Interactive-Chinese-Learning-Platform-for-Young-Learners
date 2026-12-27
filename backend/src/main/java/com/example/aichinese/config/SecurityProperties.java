package com.example.aichinese.config;

import java.util.Locale;
import java.util.regex.Pattern;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.security.jwt")
public record SecurityProperties(
        String secret,
        long expiration,
        long refreshTokenExpiration,
        String refreshTokenCookieName,
        boolean refreshTokenCookieSecure,
        String refreshTokenSameSite) {

    /** An RFC 6265 cookie-name token: letters, digits and {@code ! # $ % & ' * + - . ^ _ ` | ~}. */
    private static final Pattern COOKIE_NAME = Pattern.compile("[A-Za-z0-9!#$%&'*+\\-.^_`|~]+");
    /** Cap TTLs at 10 years so epoch-millisecond additions in JWT/cookie builders can never overflow. */
    private static final long MAX_TTL_MILLIS = 3650L * 24 * 60 * 60 * 1000;

    public SecurityProperties {
        secret = requireText(secret, "JWT secret must not be blank.");
        validateLifetime("JWT", expiration);
        validateLifetime("Refresh token", refreshTokenExpiration);
        refreshTokenCookieName = requireCookieName(refreshTokenCookieName, refreshTokenCookieSecure);
        refreshTokenSameSite = normalizeSameSite(refreshTokenSameSite);
        if ("None".equals(refreshTokenSameSite) && !refreshTokenCookieSecure) {
            throw new IllegalArgumentException("Refresh token cookies with SameSite=None must also set Secure=true.");
        }
    }

    @Override
    public String toString() {
        return "SecurityProperties[secret=[set]"
                + ", expiration=" + expiration + "ms"
                + ", refreshTokenExpiration=" + refreshTokenExpiration + "ms"
                + ", refreshTokenCookieName=" + refreshTokenCookieName
                + ", refreshTokenCookieSecure=" + refreshTokenCookieSecure
                + ", refreshTokenSameSite=" + refreshTokenSameSite + "]";
    }

    // JWT exp and cookie Max-Age are expressed in whole seconds.
    private static void validateLifetime(String token, long millis) {
        if (millis < 1000 || millis > MAX_TTL_MILLIS) {
            throw new IllegalArgumentException(token + " expiration must be between 1 second and 10 years.");
        }
    }

    private static String requireCookieName(String value, boolean secure) {
        String normalized = requireText(value, "Refresh token cookie name must not be blank.");
        if (!COOKIE_NAME.matcher(normalized).matches()) {
            throw new IllegalArgumentException("Refresh token cookie name contains an invalid character.");
        }
        // Browsers silently discard these cookies. Keep the token scoped to the refresh endpoint.
        String lower = normalized.toLowerCase(Locale.ROOT);
        if (lower.startsWith("__host-")) {
            throw new IllegalArgumentException("A __Host- cookie requires Path=/ and cannot be scoped to refresh.");
        }
        if (!secure && (lower.startsWith("__secure-") || lower.startsWith("__http-"))) {
            throw new IllegalArgumentException("A __Secure- or __Http- refresh cookie requires Secure=true.");
        }
        return normalized;
    }

    private static String normalizeSameSite(String value) {
        String normalized = requireText(value, "Refresh token SameSite policy must not be blank.");
        return switch (normalized.toLowerCase(Locale.ROOT)) {
            case "strict" -> "Strict";
            case "lax" -> "Lax";
            case "none" -> "None";
            default -> throw new IllegalArgumentException("Refresh token SameSite policy must be Strict, Lax, or None.");
        };
    }

    private static String requireText(String value, String message) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(message);
        }
        return value.strip();
    }
}
