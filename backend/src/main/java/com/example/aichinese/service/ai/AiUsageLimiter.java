package com.example.aichinese.service.ai;

import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.entity.AiUsageQuotaCounter;
import com.example.aichinese.entity.User;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.repository.AiUsageQuotaCounterRepository;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.learn.LearnClock;

/**
 * Per-user cost guard applied immediately before the provider is called.
 * The request's session is rechecked before reserving quota. Quota state is stored in the database
 * and updated under a row lock in a short transaction,
 * so concurrent requests cannot overspend the minute/day budget and a restart does not reset it.
 * The day of the daily quota is the platform day of {@link LearnClock}, like streaks and daily goals.
 */
@Component
public class AiUsageLimiter {

    /** The answer to too many requests at once; the chat stream gives the same answer for too many open streams. */
    static final String MINUTE_LIMIT_MESSAGE = "AI request limit reached. Please wait a minute before trying again.";

    private final LearnClock learnClock;
    private final int requestsPerMinute;
    private final int requestsPerDay;
    private final CurrentAccount currentAccount;
    private final AiUsageQuotaCounterRepository quotaCounterRepository;

    @Autowired
    public AiUsageLimiter(
            AiProperties aiProperties,
            CurrentAccount currentAccount,
            AiUsageQuotaCounterRepository quotaCounterRepository,
            LearnClock learnClock) {
        this(learnClock,
                aiProperties.getRateLimit().getRequestsPerMinute(),
                aiProperties.getRateLimit().getRequestsPerDay(),
                currentAccount, quotaCounterRepository);
    }

    AiUsageLimiter(
            LearnClock learnClock,
            int requestsPerMinute,
            int requestsPerDay,
            CurrentAccount currentAccount,
            AiUsageQuotaCounterRepository quotaCounterRepository) {
        this.learnClock = learnClock;
        this.requestsPerMinute = requestsPerMinute;
        this.requestsPerDay = requestsPerDay;
        this.currentAccount = currentAccount;
        this.quotaCounterRepository = quotaCounterRepository;
    }

    /**
     * Read committed: a user's first request inserts the counter its locked lookup did not find, and at REPEATABLE READ
     * that lookup would lock the index gap the newest users' counters share, so two users' first requests would
     * deadlock. The user's own row lock keeps one user's requests in turn.
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW, isolation = Isolation.READ_COMMITTED)
    public void checkProviderCallAllowed(User requestUser, String sessionId) {
        User user = currentAccount.lock(requestUser.getId(), requestUser.getSessionVersion(), sessionId);
        // The minute window stays in server-local time (as stored); the day is the platform day.
        Instant instant = learnClock.now();
        LocalDateTime now = learnClock.serverTimeAt(instant);
        LocalDate today = learnClock.dayAt(instant);
        AiUsageQuotaCounter counter = quotaCounterRepository.findLockedByUserId(user.getId())
                .orElseGet(AiUsageQuotaCounter::new);
        LocalDateTime start = counter.getMinuteStartedAt();
        // Nearby servers can disagree by a few seconds. A small backwards step must not refill the window.
        // A larger backwards jump (e.g. the server's DST change) starts a fresh minute.
        if (start == null || !now.isAfter(start.minusMinutes(1)) || !now.isBefore(start.plusMinutes(1))) {
            counter.setMinuteStartedAt(now);
            counter.setMinuteCount(0);
        }
        // Never reopen yesterday when two servers straddle platform midnight.
        if (counter.getUsageDay() == null || today.isAfter(counter.getUsageDay())) {
            counter.setUsageDay(today);
            counter.setDayCount(0);
        }
        enforceLimits(counter);
        counter.setMinuteCount(counter.getMinuteCount() + 1);
        counter.setDayCount(counter.getDayCount() + 1);
        if (counter.getId() == null) {
            counter.setUser(user);
            quotaCounterRepository.save(counter);
        }
    }

    public record DailyUsage(int used, Instant resetsAt) {
    }

    /** The count and its next reset refer to the same platform day, even if a read spans midnight. */
    @Transactional(readOnly = true)
    public DailyUsage dailyUsage(Long userId) {
        LocalDate today = learnClock.today();
        var count = quotaCounterRepository.findByUserIdAndUsageDayGreaterThanEqual(userId, today)
                .orElse(new AiUsageQuotaCounterRepository.DayCount(today, 0));
        return new DailyUsage(count.dayCount(), learnClock.startOfDayInstant(count.usageDay().plusDays(1)));
    }

    public int requestsPerDay() {
        return requestsPerDay;
    }

    public int requestsPerMinute() {
        return requestsPerMinute;
    }

    private void enforceLimits(AiUsageQuotaCounter counter) {
        if (counter.getDayCount() >= requestsPerDay) {
            throw new ResponseStatusException(TOO_MANY_REQUESTS, FriendlyErrorMessageResolver.DAILY_AI_LIMIT);
        }
        if (counter.getMinuteCount() >= requestsPerMinute) {
            throw new ResponseStatusException(TOO_MANY_REQUESTS, MINUTE_LIMIT_MESSAGE);
        }
    }
}
