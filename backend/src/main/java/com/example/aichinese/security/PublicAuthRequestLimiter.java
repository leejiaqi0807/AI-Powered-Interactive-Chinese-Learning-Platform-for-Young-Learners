package com.example.aichinese.security;

import java.time.Duration;
import java.time.InstantSource;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import com.example.aichinese.exception.RetryLaterException;

@Component
public class PublicAuthRequestLimiter {

    static final Duration WINDOW = Duration.ofMinutes(15);
    private static final int MAX_TRACKED_REQUEST_RECORDS = 10_000;

    /** Login and refresh each get this multiple of the registration allowance in independent IP buckets. */
    private static final int LOGIN_AND_REFRESH_MULTIPLIER = 3;

    private final FixedWindowCounter requests;
    private final int maxRegisterRequests;
    private final int maxLoginOrRefreshRequests;
    private final int maxForgotPasswordRequests;

    @Autowired
    public PublicAuthRequestLimiter(
            @Value("${app.security.public-auth-rate-limit.register-requests:100}") int maxRegisterRequests,
            @Value("${app.security.public-auth-rate-limit.forgot-password-requests:10}") int maxForgotPasswordRequests) {
        this(InstantSource.system(), maxRegisterRequests, maxForgotPasswordRequests, MAX_TRACKED_REQUEST_RECORDS);
    }

    PublicAuthRequestLimiter(
            InstantSource clock,
            int maxRegisterRequests,
            int maxForgotPasswordRequests,
            int maxTrackedRequestRecords) {
        if (maxRegisterRequests < 1 || maxForgotPasswordRequests < 1 || maxTrackedRequestRecords < 1) {
            throw new IllegalArgumentException("Rate limit thresholds must be positive");
        }
        this.maxRegisterRequests = maxRegisterRequests;
        // Saturates instead of overflowing: a very large registration allowance (a way to switch sign-up throttling
        // off) must not make every refresh fail with an ArithmeticException.
        this.maxLoginOrRefreshRequests = (int) Math.min(Integer.MAX_VALUE,
                (long) maxRegisterRequests * LOGIN_AND_REFRESH_MULTIPLIER);
        this.maxForgotPasswordRequests = maxForgotPasswordRequests;
        this.requests = new FixedWindowCounter(clock, WINDOW, maxTrackedRequestRecords);
    }

    public void checkRegisterAllowed(String clientIp) {
        checkIp("REGISTER", clientIp, maxRegisterRequests);
    }

    /**
     * Per-IP sign-in cap (3x registration allowance, matching refresh) so shared campus NATs sign in freely while
     * unauthenticated BCrypt CPU-exhaustion and password-spraying floods across distinct emails are bounded.
     */
    public void checkLoginAllowed(String clientIp) {
        checkIp("LOGIN", clientIp, maxLoginOrRefreshRequests);
    }

    /**
     * Refresh requests get a generous per-IP bucket (3x registration allowance) so shared campus NATs and multi-tab
     * browsers refresh freely while unauthenticated cookie-probing floods are still capped.
     */
    public void checkRefreshAllowed(String clientIp) {
        checkIp("REFRESH", clientIp, maxLoginOrRefreshRequests);
    }

    public void checkForgotPasswordAllowed(String email, String clientIp) {
        checkIpAndEmail("FORGOT_PASSWORD", email, clientIp, maxForgotPasswordRequests);
    }

    /** Reset-password link checks and submissions get their own per-IP bucket capped at the forgot-password limit. */
    public void checkResetPasswordAllowed(String clientIp) {
        checkIp("RESET_PASSWORD", clientIp, maxForgotPasswordRequests);
    }

    /** Sign-up email confirmation aligns with the registration per-IP allowance so shared campus NATs do not starve. */
    public void checkSignupConfirmationAllowed(String clientIp) {
        checkIp("SIGNUP_CONFIRM", clientIp, maxRegisterRequests);
    }

    /** E-mail change confirmation links get their own per-IP bucket, separate from password reset. */
    public void checkEmailConfirmationAllowed(String clientIp) {
        checkIp("EMAIL_CONFIRM", clientIp, maxForgotPasswordRequests);
    }

    /** Admin invitation link checks and acceptances get their own per-IP bucket, separate from password reset. */
    public void checkAdminInviteLinkAllowed(String clientIp) {
        checkIp("ADMIN_INVITE_LINK", clientIp, maxForgotPasswordRequests);
    }

    /**
     * An e-mail change link sent to a new address: per IP and per new address, capped at the forgot-password limit,
     * so a signed-in account cannot flood any address with confirmation e-mails.
     */
    public void checkEmailChangeAllowed(String newEmail, String clientIp) {
        checkIpAndEmail("EMAIL_CHANGE", newEmail, clientIp, maxForgotPasswordRequests);
    }

    /** The Help page message form: per IP and per e-mail address, capped at the forgot-password limit. */
    public void checkSupportMessageAllowed(String email, String clientIp) {
        checkIpAndEmail("SUPPORT_MESSAGE", email, clientIp, maxForgotPasswordRequests);
    }

    /** Authenticated learner support submissions (with optional 5 MB screenshot): bounded per account. */
    public void checkLearnerSupportAllowed(Long userId) {
        checkUser("LEARNER_SUPPORT", userId, maxForgotPasswordRequests);
    }

    /** Authenticated learner AI response reports (each notifies every active admin): bounded per account. */
    public void checkAiReportAllowed(Long userId) {
        checkUser("AI_REPORT", userId, maxForgotPasswordRequests);
    }

    /** An admin's "Test connection" on the AI providers page (each one is a paid provider call): bounded per account. */
    public void checkAiConnectionTestAllowed(Long userId) {
        checkUser("AI_CONNECTION_TEST", userId, maxForgotPasswordRequests);
    }

    int trackedRequestCount() {
        return Math.toIntExact(requests.cleanUpAndEstimatedSize());
    }

    /**
     * Pre-checks the e-mail bucket before incrementing the IP bucket so a target email already flooded from another
     * address does not burn a legitimate caller's shared-IP budget.
     */
    private void checkIpAndEmail(String action, String email, String clientIp, int maxRequests) {
        String emailKey = action + "_EMAIL|" + FixedWindowCounter.emailKeyPart(email);
        if (requests.isExhausted(emailKey, maxRequests)) {
            throw tooManyRequests(emailKey);
        }
        checkIp(action, clientIp, maxRequests);
        checkBucket(emailKey, maxRequests);
    }

    private void checkIp(String action, String clientIp, int maxRequests) {
        checkBucket(action + "_IP|" + FixedWindowCounter.ipKeyPart(clientIp), maxRequests);
    }

    private void checkUser(String action, Long userId, int maxRequests) {
        checkBucket(action + "_USER|" + (userId == null ? "unknown" : userId), maxRequests);
    }

    /**
     * Counts the request in its window: the n-th request of a window is refused when n is above the limit, and a
     * refused request leaves the window where it started. The reason is replaced by the general 429 sentence before
     * it reaches the client ({@code FriendlyErrorMessageResolver}), which says how long to wait by {@code Retry-After}.
     */
    private void checkBucket(String bucketKey, int maxRequests) {
        if (requests.increment(bucketKey) > maxRequests) {
            throw tooManyRequests(bucketKey);
        }
    }

    private RetryLaterException tooManyRequests(String bucketKey) {
        return new RetryLaterException("Too many requests.", requests.timeLeft(bucketKey));
    }
}
