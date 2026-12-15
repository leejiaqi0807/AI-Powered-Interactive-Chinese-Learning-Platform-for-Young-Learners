package com.example.aichinese.service.ai;

import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.config.PlatformProperties;
import com.example.aichinese.entity.AiUsageQuotaCounter;
import com.example.aichinese.entity.User;
import com.example.aichinese.repository.AiUsageQuotaCounterRepository;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.support.ApiIntegrationTest;

class AiUsageLimiterTests extends ApiIntegrationTest {

    private static final String PLATFORM_ZONE = "Asia/Singapore";
    private static final Instant FIXED_INSTANT = Instant.parse("2026-05-25T01:00:00Z");
    private static final LocalDateTime FIXED_LOCAL_DATE_TIME = LocalDateTime.ofInstant(FIXED_INSTANT, ZoneId.systemDefault());
    private static final LocalDate FIXED_USAGE_DAY = LocalDate.of(2026, 5, 25);
    private static final long MOCK_USER_ID = 99L;
    private static final int MINUTE_QUOTA = 2;
    private static final int DAILY_QUOTA = 1;
    private static final int GENEROUS_QUOTA = 10;
    private static final int STALE_COUNTER_VALUE = 99;

    @Autowired
    private CurrentAccount currentAccount;

    @Autowired
    private AiUsageQuotaCounterRepository quotaCounterRepository;

    @Autowired
    private TransactionTemplate transactionTemplate;

    @Autowired
    private AiUsageLimiter springManagedLimiter;

    private record SignedInUser(User account, String sessionId) {
        Long id() {
            return account.getId();
        }

        void request(AiUsageLimiter limiter) {
            limiter.checkProviderCallAllowed(account, sessionId);
        }
    }

    @Test
    void rejectsRequestsPastMinuteQuotaAndPersistsCounter() {
        AiUsageLimiter limiter = limiterAtFixedInstant(MINUTE_QUOTA, GENEROUS_QUOTA);
        var user = createUser("minute-quota");

        allow(limiter, user);
        allow(limiter, user);

        assertHttpError(() -> allow(limiter, user), 429,
                "AI request limit reached. Please wait a minute before trying again.");

        AiUsageQuotaCounter counter = persistedCounter(user.id());
        assertThat(counter.getMinuteCount()).isEqualTo(MINUTE_QUOTA);
        assertThat(counter.getDayCount()).isEqualTo(MINUTE_QUOTA);
    }

    @Test
    void aSlowerServerCannotRefillTheMinuteQuota() {
        var user = createUser("minute-skew");
        allow(limiterAtFixedInstant(1, GENEROUS_QUOTA), user);
        var slower = new AiUsageLimiter(platformClock(FIXED_INSTANT.minusSeconds(1)), 1, GENEROUS_QUOTA,
                currentAccount, quotaCounterRepository);
        assertHttpError(() -> allow(slower, user), 429);
        assertThat(persistedCounter(user.id()).getDayCount()).isOne();
    }

    @Test
    void aSlowerServerAtMidnightSeesTheSameDailyBudgetAndReset() {
        var user = createUser("midnight-skew");
        Instant midnight = Instant.parse("2026-05-25T16:00:00Z");
        var faster = new AiUsageLimiter(platformClock(midnight), GENEROUS_QUOTA, DAILY_QUOTA,
                currentAccount, quotaCounterRepository);
        var slower = new AiUsageLimiter(platformClock(midnight.minusSeconds(1)), GENEROUS_QUOTA, DAILY_QUOTA,
                currentAccount, quotaCounterRepository);
        allow(faster, user);
        assertThat(slower.dailyUsage(user.id())).isEqualTo(new AiUsageLimiter.DailyUsage(
                1, Instant.parse("2026-05-26T16:00:00Z")));
        assertHttpError(() -> allow(slower, user), 429, "Daily AI request limit reached.");
        assertThat(persistedCounter(user.id()).getUsageDay()).isEqualTo(FIXED_USAGE_DAY.plusDays(1));
    }

    @Test
    void maintainsIndependentQuotasPerStudentInSharedStore() {
        AiUsageLimiter limiter = limiterAtFixedInstant(DAILY_QUOTA, DAILY_QUOTA);
        var first = createUser("first-quota");
        var second = createUser("second-quota");

        allow(limiter, first);
        allow(limiter, second);

        assertThat(persistedCounter(first.id()).getDayCount()).isEqualTo(1);
        assertThat(persistedCounter(second.id()).getDayCount()).isEqualTo(1);
    }

    @Test
    void rejectsRequestsPastDailyQuota() {
        AiUsageLimiter limiter = limiterAtFixedInstant(GENEROUS_QUOTA, DAILY_QUOTA);
        var user = createUser("daily-quota");

        allow(limiter, user);

        assertHttpError(() -> allow(limiter, user), 429,
                "Daily AI request limit reached.");
    }

    @Test
    void springManagedLimiterOpensItsOwnTransaction() {
        var user = createUser("spring-managed-quota");

        user.request(springManagedLimiter);
        assertThat(persistedCounter(user.id()).getDayCount()).isEqualTo(1);
    }

    /** SDD 5.6: per-user limits of 10 AI requests per minute and 100 per day. */
    @Test
    void springManagedLimiterUsesTheDocumentedQuota() {
        assertThat(springManagedLimiter.requestsPerMinute()).isEqualTo(10);
        assertThat(springManagedLimiter.requestsPerDay()).isEqualTo(100);
    }

    @Test
    void startsANewMinuteAndANewDayOnACounterFromAnEarlierWindow() {
        CurrentAccount mockAccount = mock(CurrentAccount.class);
        AiUsageQuotaCounterRepository mockQuotaRepository = mock(AiUsageQuotaCounterRepository.class);
        User user = testUser(MOCK_USER_ID);
        AiUsageQuotaCounter counter = staleCounter(user);
        when(mockAccount.lock(MOCK_USER_ID, user.getSessionVersion(), "session-1")).thenReturn(user);
        when(mockQuotaRepository.findLockedByUserId(MOCK_USER_ID)).thenReturn(Optional.of(counter));
        AiUsageLimiter limiter = new AiUsageLimiter(platformClock(FIXED_INSTANT), GENEROUS_QUOTA, GENEROUS_QUOTA,
                mockAccount, mockQuotaRepository);

        limiter.checkProviderCallAllowed(user, "session-1");

        // The request's browser session is checked as the account is locked.
        verify(mockAccount).lock(MOCK_USER_ID, user.getSessionVersion(), "session-1");
        assertThat(counter.getMinuteStartedAt()).isEqualTo(FIXED_LOCAL_DATE_TIME);
        assertThat(counter.getMinuteCount()).isEqualTo(1);
        assertThat(counter.getUsageDay()).isEqualTo(FIXED_USAGE_DAY);
        assertThat(counter.getDayCount()).isEqualTo(1);
    }

    /** The daily quota counts platform days, as streaks and daily goals do, not the days of the server's zone. */
    @Test
    void theDailyQuotaFollowsThePlatformDayNotTheServerZone() {
        // 20:00 UTC is already 04:00 on the 26th in Singapore.
        var lateEveningInUtc = platformClock(Instant.parse("2026-05-25T20:00:00Z"));
        var user = createUser("platform-day");
        // Use the 25th's quota before Singapore reaches midnight.
        allow(limiterAtFixedInstant(GENEROUS_QUOTA, DAILY_QUOTA), user);
        AiUsageLimiter limiter = new AiUsageLimiter(lateEveningInUtc, GENEROUS_QUOTA, DAILY_QUOTA,
                currentAccount, quotaCounterRepository);

        var usage = limiter.dailyUsage(user.id());
        assertThat(usage.used()).isZero();
        assertThat(usage.resetsAt()).isEqualTo(Instant.parse("2026-05-26T16:00:00Z"));
        allow(limiter, user);
        AiUsageQuotaCounter counter = persistedCounter(user.id());
        assertThat(counter.getUsageDay()).isEqualTo(LocalDate.of(2026, 5, 26));
        assertThat(counter.getDayCount()).isEqualTo(1);
        assertThat(limiter.dailyUsage(user.id()).used()).isEqualTo(1);
    }

    @Test
    void dailyResetUsesTheNextLocalDayAfterTheClockChanges() {
        Clock beforeChange = Clock.fixed(Instant.parse("2026-03-08T08:00:00Z"), ZoneOffset.UTC);
        var localDay = new LearnClock(new PlatformProperties("America/Los_Angeles"), beforeChange);
        var limiter = new AiUsageLimiter(localDay, GENEROUS_QUOTA, DAILY_QUOTA,
                mock(CurrentAccount.class), mock(AiUsageQuotaCounterRepository.class));
        assertThat(limiter.dailyUsage(MOCK_USER_ID).resetsAt()).isEqualTo(Instant.parse("2026-03-09T07:00:00Z"));
    }

    /**
     * Two users' first AI requests at the same moment both get their counter. The counter is looked up with a lock and
     * inserted when missing; at MySQL's default REPEATABLE READ that lookup locks the index gap where the row would go,
     * which the newest users share, so the second user's insert would wait for the first user's request (and two such
     * requests would deadlock). Here the first request pauses right after its lookup while the second one runs.
     */
    @Test
    void twoUsersFirstRequestsAtOnceAreBothCounted() throws Exception {
        var first = createUser("first-request");
        var second = createUser("first-request");

        withPausedOperation(
                pause -> withAfterMethod(quotaCounterRepository, "findLockedByUserId", pause, () ->
                        first.request(springManagedLimiter)),
                () -> second.request(springManagedLimiter));

        assertThat(persistedCounter(first.id()).getDayCount()).isEqualTo(1);
        assertThat(persistedCounter(second.id()).getDayCount()).isEqualTo(1);
    }

    private AiUsageLimiter limiterAtFixedInstant(int requestsPerMinute, int requestsPerDay) {
        return new AiUsageLimiter(
                platformClock(FIXED_INSTANT),
                requestsPerMinute,
                requestsPerDay,
                currentAccount,
                quotaCounterRepository);
    }

    private static LearnClock platformClock(Instant instant) {
        return new LearnClock(new PlatformProperties(PLATFORM_ZONE), Clock.fixed(instant, ZoneOffset.UTC));
    }

    private AiUsageQuotaCounter persistedCounter(Long userId) {
        return transactionTemplate.execute(status -> quotaCounterRepository.findLockedByUserId(userId)
                .orElseThrow());
    }

    private SignedInUser createUser(String prefix) {
        User created = transactionTemplate.execute(status -> {
            User user = testUser(null);
            user.setEmail(prefix + "-" + UUID.randomUUID() + "@example.com");
            user.setDisplayName(prefix);
            return userRepository.saveAndFlush(user);
        });
        return new SignedInUser(created, refreshTokenService.issue(created, false).sessionId());
    }

    private static User testUser(Long id) {
        User user = new User();
        user.setId(id);
        user.setPasswordHash("password-hash");
        user.setActive(true);
        return user;
    }

    /** A counter far over both quotas whose minute ended exactly now and whose day was yesterday. */
    private static AiUsageQuotaCounter staleCounter(User user) {
        AiUsageQuotaCounter counter = new AiUsageQuotaCounter();
        counter.setId(1L);
        counter.setUser(user);
        counter.setMinuteStartedAt(FIXED_LOCAL_DATE_TIME.minusMinutes(1));
        counter.setMinuteCount(STALE_COUNTER_VALUE);
        counter.setUsageDay(FIXED_USAGE_DAY.minusDays(1));
        counter.setDayCount(STALE_COUNTER_VALUE);
        return counter;
    }

    private void allow(AiUsageLimiter limiter, SignedInUser user) {
        transactionTemplate.executeWithoutResult(status -> user.request(limiter));
    }
}
