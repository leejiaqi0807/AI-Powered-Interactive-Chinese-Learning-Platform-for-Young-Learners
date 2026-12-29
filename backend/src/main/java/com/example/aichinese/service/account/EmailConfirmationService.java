package com.example.aichinese.service.account;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.EmailProperties;
import com.example.aichinese.dto.account.EmailConfirmationResponse;
import com.example.aichinese.entity.EmailConfirmationToken;
import com.example.aichinese.entity.User;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.repository.EmailConfirmationTokenRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.TransactionalEmailDispatcher;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * Confirming a new student's e-mail address: a link is e-mailed at sign-up and can be sent again from Home or from the
 * page of a link that failed (once a minute, five times in any rolling one-day period). Opening it marks the address
 * confirmed; learning is never blocked while it waits.
 * Seeded accounts, invited admins and addresses changed through Account are confirmed without this link.
 * A password reset through the mailed link confirms the address too.
 */
@Service
@RequiredArgsConstructor
public class EmailConfirmationService {

    private static final Duration LINK_TTL = Duration.ofDays(3);
    private static final Duration RESEND_INTERVAL = Duration.ofMinutes(1);
    private static final int MAX_LINKS_PER_DAY = 5;

    private final CurrentAccount currentAccount;
    private final EmailConfirmationTokenRepository tokenRepository;
    private final TransactionalEmailDispatcher emailDispatcher;
    private final EmailProperties emailProperties;
    private final AuditLogService auditLogService;
    private final EmailVerificationTokenClaimer tokenClaimer;

    /** Sign-up: the first link (the account is new, so there is nothing to limit or retire yet). */
    @Transactional
    public void sendFirstLink(User user) {
        if (emailProperties.enabled()) {
            issue(user, LocalDateTime.now());
        }
    }

    /** "Send the link again". READ_COMMITTED sees concurrent updates under the account lock without gap locks. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public EmailConfirmationResponse resend(SecurityUserDetails currentUser) {
        User user = currentAccount.lock(currentUser);
        if (user.getEmailVerifiedAt() != null) {
            throw new ResponseStatusException(BAD_REQUEST, "Your email address is already confirmed.");
        }
        if (!emailProperties.enabled()) {
            return status(user);
        }
        LocalDateTime now = LocalDateTime.now();
        List<EmailConfirmationToken> recent = tokenRepository
                .findByUserIdAndCreatedAtAfterOrderByCreatedAtDescIdDesc(user.getId(), now.minusDays(1));
        if (recent.size() >= MAX_LINKS_PER_DAY) {
            throw new ResponseStatusException(TOO_MANY_REQUESTS,
                    FriendlyErrorMessageResolver.DAILY_CONFIRMATION_LINK_LIMIT);
        }
        if (!recent.isEmpty() && recent.getFirst().getCreatedAt().isAfter(now.minus(RESEND_INTERVAL))) {
            throw new ResponseStatusException(TOO_MANY_REQUESTS,
                    FriendlyErrorMessageResolver.CONFIRMATION_LINK_COOLDOWN);
        }
        // Only the newest link works.
        tokenRepository.retireOpenTokensForUser(user.getId(), now);
        issue(user, now);
        return status(user);
    }

    /** Opens the link (public: the token is the proof). Returns the confirmed address. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public String confirm(String rawToken) {
        EmailVerificationTokenClaimer.Claimed<EmailConfirmationToken> claimed = tokenClaimer.claim(
                tokenRepository,
                rawToken,
                // Returning to an earlier address must not reactivate its original sign-up link.
                (user, token) -> user.getEmailVerifiedAt() == null && TextUtils.sameEmail(user.getEmail(), token.getEmail()),
                "This confirmation link has expired.");
        User user = claimed.user();
        markConfirmed(user, claimed.claimedAt(), "User confirmed the email address of their new account.");
        return user.getEmail();
    }

    /**
     * The password was reset through the link mailed to the account's address (a change of address retires that link), so
     * its owner reads this mailbox: the address is confirmed as by the confirmation link, which is not needed any more.
     * The caller holds the account's lock.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void confirmByPasswordReset(User user, LocalDateTime now) {
        if (user.getEmailVerifiedAt() != null) {
            return;
        }
        tokenRepository.retireOpenTokensForUser(user.getId(), now);
        markConfirmed(user, now, "User confirmed their email address with a password reset link.");
    }

    private void markConfirmed(User user, LocalDateTime now, String description) {
        user.setEmailVerifiedAt(now);
        // Account deletion needs this ownership record before a subsequent email change releases the address.
        auditLogService.record(user, AuditLogService.ACTION_EMAIL_CONFIRMED,
                AuditLogService.TARGET_USER, user.getId(), description);
    }

    public EmailConfirmationResponse status(User user) {
        boolean confirmed = user.getEmailVerifiedAt() != null;
        return new EmailConfirmationResponse(user.getEmail(), confirmed, emailProperties.enabled(), !confirmed
                && tokenRepository.existsByUserIdAndUsedAtIsNullAndExpiresAtAfter(user.getId(), LocalDateTime.now()));
    }

    private void issue(User user, LocalDateTime now) {
        String rawToken = SecureTokens.newHexToken();
        EmailConfirmationToken token = new EmailConfirmationToken();
        token.initialize(user, SecureTokens.sha256Hex(rawToken), now.plus(LINK_TTL));
        token.setEmail(user.getEmail());
        tokenRepository.save(token);
        emailDispatcher.enqueueSignupConfirmation(user,
                emailProperties.resolveFrontendUrl("confirm-email")
                        + "?token=" + rawToken + "&kind=signup");
    }
}
