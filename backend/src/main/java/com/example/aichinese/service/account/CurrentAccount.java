package com.example.aichinese.service.account;

import static org.springframework.http.HttpStatus.UNAUTHORIZED;

import java.time.LocalDateTime;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.User;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.repository.RefreshTokenRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.SecurityUserDetails;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import lombok.RequiredArgsConstructor;

/**
 * Loads the account owned by a request and checks both its session version and its browser session (the sign-in every
 * access token names). Locking variants protect the account and its session until the caller commits.
 */
@Component
@RequiredArgsConstructor
public class CurrentAccount {

    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final EntityManager entityManager;

    /**
     * The row of the signed-in user by the request principal's id; user rows are anonymised rather than deleted, so
     * absence is treated as an invalidated session (401). Lookups by any other user id need their own 404 check.
     */
    public User findById(Long userId) {
        return userRepository.findById(userId).orElseThrow(CurrentAccount::sessionExpired);
    }

    /** Load roles and confirm that the browser session still belongs to the original account in one read. */
    public User require(SecurityUserDetails currentUser) {
        User user = userRepository.findSessionAccount(
                        currentUser.getUsername(), currentUser.getSessionId(), LocalDateTime.now())
                .filter(account -> account.getId().equals(currentUser.getUserId()))
                .orElseThrow(CurrentAccount::sessionExpired);
        AccountGuards.requireCurrent(user, currentUser.getSessionVersion());
        return user;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public User lock(SecurityUserDetails principal) {
        return lock(principal.getUserId(), principal.getSessionVersion(), principal.getSessionId());
    }

    /** Protect the actor from revocation during a write to other rows, without serializing independent edits. */
    @Transactional(propagation = Propagation.MANDATORY)
    public User lockForRead(SecurityUserDetails principal) {
        return lock(principal.getUserId(), principal.getSessionVersion(), principal.getSessionId(), LockModeType.PESSIMISTIC_READ);
    }

    /**
     * Locks the original account and validates both {@code sessionVersion} and that the browser's refresh-token family
     * ({@code sessionId}) has not been signed out or expired.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public User lock(Long userId, long sessionVersion, String sessionId) {
        return lock(userId, sessionVersion, sessionId, LockModeType.PESSIMISTIC_WRITE);
    }

    private User lock(Long userId, long sessionVersion, String sessionId, LockModeType mode) {
        User user = findById(userId);
        // Refresh also replaces an earlier managed snapshot after waiting for account deletion/revocation.
        entityManager.refresh(user, mode);
        requireCurrentSession(user, sessionVersion, sessionId);
        return user;
    }

    /**
     * Locks both the acting account and {@code other} in deterministic ascending id order (preventing deadlocks when
     * two accounts act on each other), then verifies the actor's session version and browser session family.
     * {@code other} is null for a visitor's support request, which has no account.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public User lockWith(SecurityUserDetails actor, User other) {
        User user = findById(actor.getUserId());
        lockInIdOrder(user, other);
        requireCurrentSession(user, actor.getSessionVersion(), actor.getSessionId());
        return user;
    }

    private void lockInIdOrder(User user, User other) {
        User first = other != null && other.getId() < user.getId() ? other : user;
        User second = first == user ? other : user;
        entityManager.refresh(first, LockModeType.PESSIMISTIC_WRITE);
        if (second != null && !second.getId().equals(first.getId())) {
            entityManager.refresh(second, LockModeType.PESSIMISTIC_WRITE);
        }
    }

    /**
     * Verifies under a {@code PESSIMISTIC_READ} lock on {@code refresh_tokens} that the caller's browser session family
     * has not been signed out or expired. Callers must already hold the lock on {@code users} so global lock order
     * ({@code users -> refresh_tokens}) is preserved.
     */
    private void requireCurrentSession(User user, long version, String sessionId) {
        AccountGuards.requireCurrent(user, version);
        if (refreshTokenRepository.findActiveSessionTokenIdLocked(user.getId(), sessionId, LocalDateTime.now()).isEmpty()) {
            throw sessionExpired();
        }
    }

    private static ResponseStatusException sessionExpired() {
        return new ResponseStatusException(UNAUTHORIZED, FriendlyErrorMessageResolver.SESSION_EXPIRED);
    }
}
