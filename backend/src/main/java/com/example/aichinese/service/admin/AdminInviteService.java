package com.example.aichinese.service.admin;

import static com.example.aichinese.service.AuditLogService.ACTION_INVITE_CANCELLED;
import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.EmailProperties;
import com.example.aichinese.dto.admin.AdminInviteResponse.State;
import com.example.aichinese.dto.admin.AdminInviteResponse;
import com.example.aichinese.dto.auth.AcceptAdminInviteRequest;
import com.example.aichinese.dto.auth.LinkTokenResponse;
import com.example.aichinese.entity.AdminInvite;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.AdminInviteRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.TransactionalEmailDispatcher;
import com.example.aichinese.service.account.AccountGuards;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.util.LanguageCodes;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityNotFoundException;
import jakarta.persistence.LockModeType;

import lombok.RequiredArgsConstructor;

/**
 * Inviting another admin: the invitee gets an e-mail link, sets a name and a password, and only then does the admin
 * account exist (it appears in Users). Sending the invite again replaces the link; cancelling it stops the link until
 * the cancel is undone.
 */
@Service
@RequiredArgsConstructor
public class AdminInviteService {

    public static final String TARGET_TYPE = "AdminInvite";
    private static final String ACTION_SENT = "ADMIN_INVITE_SENT";

    private static final Duration INVITE_TTL = Duration.ofDays(7);
    private static final Duration EXPIRED_LISTED = Duration.ofDays(30);
    private static final String INVALID_INVITE = "This invite link is invalid or has expired. Ask an admin to send a new one.";
    private static final String INVITE_NOT_FOUND = "This invite was not found.";
    private static final String INVITE_CHANGED = "This invite has changed. Check the latest invitation before trying again.";
    private static final String INVITE_ACCEPTED = "This invite was already accepted.";
    private static final String INVITE_EXPIRED = "This invite has expired. Send a new invite.";

    private final AdminInviteRepository inviteRepository;
    private final OperationReceipts receipts;
    private final UserRepository userRepository;
    private final AuthService authService;
    private final PasswordEncoder passwordEncoder;
    private final TransactionalEmailDispatcher emailDispatcher;
    private final EmailProperties emailProperties;
    private final AuditLogService auditLogService;
    private final CurrentAccount currentAccount;
    private final EntityManager entityManager;

    /** The invites still open, and for some weeks those nobody used in time: the mail may never have arrived. */
    @Transactional(readOnly = true)
    public List<AdminInviteResponse> unaccepted() {
        return inviteRepository.findPending(LocalDateTime.now().minus(EXPIRED_LISTED));
    }

    @Transactional(readOnly = true)
    public AdminInviteResponse.Status status(Long id) {
        AdminInvite invite = inviteRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, INVITE_NOT_FOUND));
        State state;
        if (invite.getAcceptedAt() != null || userRepository.existsByEmailIgnoreCase(invite.getEmail())) {
            state = State.REGISTERED;
        } else if (!invite.getExpiresAt().isAfter(LocalDateTime.now())) {
            state = State.EXPIRED;
        } else {
            state = invite.getCancelledAt() == null ? State.PENDING : State.CANCELLED;
        }
        return new AdminInviteResponse.Status(state, invite.getUpdatedAt());
    }

    /**
     * Uniqueness of unaccepted invites per email is enforced by {@code uk_admin_invites_unaccepted_email}, avoiding
     * SERIALIZABLE full-table shared locks on {@code users} and S-to-X lock-upgrade deadlocks.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminInviteResponse invite(SecurityUserDetails currentUser, String email, UUID operationId,
            Instant expectedSentAt) {
        return invite(currentUser, email, operationId, expectedSentAt, false);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminInviteResponse invite(SecurityUserDetails currentUser, String email, UUID operationId,
            Instant expectedSentAt, boolean renewExpired) {
        if (renewExpired && expectedSentAt == null) {
            throw new ResponseStatusException(CONFLICT, INVITE_CHANGED);
        }
        User admin = currentAccount.lock(currentUser);
        return receipts.runWithReference(operationId, admin.getId(),
                Arrays.asList(renewExpired ? "admin.renewExpiredInvite" : "admin.invite", email, expectedSentAt),
                SentInvite.class, () -> sendInvite(admin, email, expectedSentAt, renewExpired),
                sent -> new SentInvite(sent.id(), sent.sentAt()),
                saved -> inviteRepository.findPendingById(saved.id(), LocalDateTime.now())
                        .filter(current -> current.sentAt().equals(saved.sentAt()))
                        .orElseThrow(() -> new ResponseStatusException(CONFLICT, INVITE_CHANGED)));
    }

    /** Resends reuse the row. Keep the exact sending in the receipt without storing an email or link. */
    private record SentInvite(Long id, LocalDateTime sentAt) {
    }

    private AdminInviteResponse sendInvite(User admin, String email, Instant expectedSentAt, boolean renewExpired) {
        emailProperties.requireLinkDelivery();

        AdminInvite invite = inviteRepository.findLockedByEmailAndAcceptedAtIsNull(email)
                .orElseGet(AdminInvite::new);
        // Check after acquiring the invite lock so an accept() that committed while waiting is visible under READ_COMMITTED.
        AccountGuards.requireUnregisteredEmail(userRepository, email);
        // A renewal must still target the expired link the admin saw, even after another tab sent a replacement.
        if (expectedSentAt != null) {
            requireSameLink(invite, expectedSentAt);
            if (invite.getCancelledAt() != null) {
                throw new ResponseStatusException(CONFLICT, INVITE_CHANGED);
            }
            if (!renewExpired) {
                requireUnexpired(invite);
            } else if (invite.getExpiresAt().isAfter(LocalDateTime.now())) {
                throw new ResponseStatusException(CONFLICT, INVITE_CHANGED);
            }
        }
        invite.setEmail(email);
        String rawToken = SecureTokens.newHexToken();
        invite.setTokenHash(SecureTokens.sha256Hex(rawToken));
        // As precise as the column, so that a repeated request reads back what the first one was told.
        invite.setExpiresAt(LocalDateTime.now().truncatedTo(ChronoUnit.MICROS).plus(INVITE_TTL));
        invite.setCancelledAt(null);
        // Flushed at once: a sent-again invite's sentAt (its updated_at, set on flush) must be this sending.
        inviteRepository.saveAndFlush(invite);

        emailDispatcher.enqueueAdminInvite(email, admin, emailProperties.passwordPageLink("invite", rawToken));
        auditLogService.record(admin, ACTION_SENT, new AuditTarget(TARGET_TYPE, invite.getId(), email), null,
                "Admin requested an invitation email.");
        return new AdminInviteResponse(invite.getId(), email, invite.getUpdatedAt(), invite.getExpiresAt());
    }

    /** Keeps the token so an admin can undo the cancellation before it expires. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void cancel(SecurityUserDetails currentUser, Long inviteId, Instant expectedSentAt) {
        User admin = currentAccount.lock(currentUser);
        AdminInvite invite = requireUnacceptedForUpdate(inviteId, expectedSentAt);
        if (invite.getCancelledAt() != null) {
            throw new ResponseStatusException(NOT_FOUND, INVITE_NOT_FOUND);
        }
        requireUnexpired(invite);
        inviteRepository.markCancelled(invite.getId(), invite.getUpdatedAt(), LocalDateTime.now());
        auditLogService.record(admin, ACTION_INVITE_CANCELLED,
                new AuditTarget(TARGET_TYPE, invite.getId(), invite.getEmail()), null,
                "Admin cancelled the admin invite.");
    }

    /**
     * An admin who loses access leaves no way in open: the pending invites they sent are cancelled with the account. An
     * invite that another admin has sent again since is that admin's and stays.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void cancelSentBy(User sender, User admin) {
        LocalDateTime now = LocalDateTime.now();
        for (AdminInviteResponse invite : inviteRepository.findPendingSentBy(sender.getId(), now, TARGET_TYPE, ACTION_SENT)) {
            if (inviteRepository.markCancelled(invite.id(), invite.sentAt(), now) > 0) {
                auditLogService.record(admin, ACTION_INVITE_CANCELLED,
                        new AuditTarget(TARGET_TYPE, invite.id(), invite.email()), null,
                        "The admin invite was cancelled: the admin who sent it was deactivated.");
            }
        }
    }

    /**
     * The Undo of "Cancel invite": the invite is pending again, with the link, the expiry and the sending time it had.
     * An invite that is not cancelled (never cancelled, or sent again meanwhile) stays as it is.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminInviteResponse restore(SecurityUserDetails currentUser, Long inviteId, Instant expectedSentAt) {
        User admin = currentAccount.lock(currentUser);
        AdminInvite invite = requireUnacceptedForUpdate(inviteId, expectedSentAt);
        requireUnexpired(invite);
        AccountGuards.requireUnregisteredEmail(userRepository, invite.getEmail());
        AdminInviteResponse response = new AdminInviteResponse(
                invite.getId(), invite.getEmail(), invite.getUpdatedAt(), invite.getExpiresAt());
        if (inviteRepository.clearCancelled(invite.getId()) > 0) {
            auditLogService.record(admin, "ADMIN_INVITE_RESTORED",
                    new AuditTarget(TARGET_TYPE, response.id(), response.email()), null,
                    "Admin undid the cancelling of the admin invite; its link works again.");
        }
        return response;
    }

    private AdminInvite requireUnacceptedForUpdate(Long inviteId, Instant expectedSentAt) {
        AdminInvite invite = inviteRepository.findById(inviteId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, INVITE_NOT_FOUND));
        try {
            entityManager.refresh(invite, LockModeType.PESSIMISTIC_WRITE);
        } catch (EntityNotFoundException deleted) {
            throw new ResponseStatusException(NOT_FOUND, INVITE_NOT_FOUND, deleted);
        }
        if (invite.getAcceptedAt() != null) {
            throw new ResponseStatusException(CONFLICT, INVITE_ACCEPTED);
        }
        requireSameLink(invite, expectedSentAt);
        return invite;
    }

    /** Cancel and Undo preserve updatedAt. Only a new sending changes it. Check under the invite row lock. */
    private static void requireSameLink(AdminInvite invite, Instant expectedSentAt) {
        if (!invite.isUnchangedSince(expectedSentAt)) {
            throw new ResponseStatusException(CONFLICT, INVITE_CHANGED);
        }
    }

    private static void requireUnexpired(AdminInvite invite) {
        if (!invite.getExpiresAt().isAfter(LocalDateTime.now())) {
            throw new ResponseStatusException(CONFLICT, INVITE_EXPIRED);
        }
    }

    @Transactional(readOnly = true)
    public LinkTokenResponse check(String rawToken) {
        return new LinkTokenResponse(requireUsable(rawToken).getEmail());
    }

    /**
     * Creates the admin account (active) with the invitee's name and password, and the interface language the invitee
     * accepted in (English when the request names none), like a sign-up.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LinkTokenResponse accept(AcceptAdminInviteRequest request, String clientIp) {
        AuthService.validatePasswords(request.password(), request.confirmPassword());
        AdminInvite invite = requireUsable(request.token());
        // Pre-encode before acquiring the invite update lock so BCrypt(12) never holds row write locks.
        String encodedPassword = passwordEncoder.encode(request.password());
        LocalDateTime now = LocalDateTime.now();
        // Used up by a conditional update, like the other e-mailed links: one cancelled, sent again or accepted since
        // it was read creates no account.
        if (inviteRepository.markAccepted(invite.getTokenHash(), now) != 1) {
            throw new ResponseStatusException(BAD_REQUEST, INVALID_INVITE);
        }
        User saved = authService.createAccountWithEncodedPassword(request.fullName(), invite.getEmail(), encodedPassword,
                LanguageCodes.normalizeOrDefault(request.preferredLanguage()), RoleName.ADMIN);
        saved.setEmailVerifiedAt(now);
        if (saved.requirePrimaryRole() == com.example.aichinese.entity.enums.RoleName.ADMIN) {
            com.example.aichinese.service.account.AdminSessions.signal("ADMIN_CREATED");
        }

        auditLogService.record(saved, "ADMIN_INVITE_ACCEPTED", AuditTarget.user(saved), null,
                "The invited admin set a password; the admin account is active.");
        authService.liftSignInPause(saved, clientIp);
        return new LinkTokenResponse(saved.getEmail());
    }

    /** The invite of a link that still works: not accepted, not cancelled and not expired. */
    private AdminInvite requireUsable(String rawToken) {
        AdminInvite invite = inviteRepository.findByTokenHash(SecureTokens.sha256Hex(rawToken))
                .filter(found -> found.getAcceptedAt() == null)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, INVALID_INVITE));
        // Signing up with the invited address cancels the invite, and no new one can be sent to it. Say so first: "ask
        // for a new invite" would send the invitee in a circle.
        AccountGuards.requireUnregisteredEmail(userRepository, invite.getEmail());
        if (invite.getCancelledAt() != null || !invite.getExpiresAt().isAfter(LocalDateTime.now())) {
            throw new ResponseStatusException(BAD_REQUEST, INVALID_INVITE);
        }
        return invite;
    }
}
