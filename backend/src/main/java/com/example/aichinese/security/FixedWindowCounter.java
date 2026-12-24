package com.example.aichinese.security;

import java.time.Duration;
import java.time.Instant;
import java.time.InstantSource;
import java.util.concurrent.atomic.AtomicLong;

import com.example.aichinese.util.TextUtils;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.github.benmanes.caffeine.cache.Ticker;

/**
 * Shared fixed-window counter mechanics for in-memory auth rate limiters. Wires a Caffeine {@link Ticker} to the
 * injected {@link InstantSource} so cache expiration stays aligned with logical clocks in tests and production.
 */
final class FixedWindowCounter {

    private static final int MAX_EMAIL_KEY_LENGTH = 320;
    private static final int MAX_IP_KEY_LENGTH = 64;

    private final Cache<String, WindowRecord> windows;
    private final InstantSource clock;
    private final Duration window;

    FixedWindowCounter(InstantSource clock, Duration window, int maxTrackedRecords) {
        this.clock = clock;
        this.window = window;
        this.windows = Caffeine.newBuilder()
                .maximumSize(maxTrackedRecords)
                .expireAfterAccess(window)
                .ticker(tickerFor(clock))
                .build();
    }

    static Ticker tickerFor(InstantSource clock) {
        if (clock == InstantSource.system()) {
            return Ticker.systemTicker();
        }
        Instant origin = clock.instant();
        AtomicLong highWaterMark = new AtomicLong();
        return () -> {
            long elapsed = Duration.between(origin, clock.instant()).toNanos();
            return highWaterMark.accumulateAndGet(elapsed, Math::max);
        };
    }

    /** An e-mail address as part of a limiter key: stripped, compared ignoring case, and bounded. */
    static String emailKeyPart(String email) {
        return email == null ? "" : TextUtils.safeTruncate(TextUtils.normalizeEmail(email), MAX_EMAIL_KEY_LENGTH);
    }

    /** A client IP (already canonical, see ClientIpResolver) as part of a limiter key: stripped and bounded. */
    static String ipKeyPart(String clientIp) {
        return clientIp == null ? "" : TextUtils.safeTruncate(clientIp.strip(), MAX_IP_KEY_LENGTH);
    }

    boolean isExhausted(String key, int maxRequests) {
        WindowRecord existing = windows.getIfPresent(key);
        return existing != null && existing.isOpenAt(clock.instant(), window) && existing.count >= maxRequests;
    }

    long increment(String key) {
        Instant now = clock.instant();
        WindowRecord updated = windows.asMap().compute(key, (ignored, existing) ->
                existing == null || !existing.isOpenAt(now, window)
                        ? new WindowRecord(now, 1)
                        : new WindowRecord(existing.windowStartedAt, existing.count + 1));
        return updated.count;
    }

    /** How long the open window of a key still counts its requests. */
    Duration timeLeft(String key) {
        WindowRecord existing = windows.getIfPresent(key);
        Instant now = clock.instant();
        return existing == null || !existing.isOpenAt(now, window)
                ? Duration.ZERO
                : Duration.between(now, existing.windowStartedAt.plus(window));
    }

    void invalidate(String key) {
        windows.invalidate(key);
    }

    long cleanUpAndEstimatedSize() {
        windows.cleanUp();
        return windows.estimatedSize();
    }

    private record WindowRecord(Instant windowStartedAt, long count) {

        /** Whether the window that started at {@code windowStartedAt} still counts requests at {@code now}. */
        boolean isOpenAt(Instant now, Duration window) {
            return windowStartedAt.plus(window).isAfter(now);
        }
    }
}
