package com.example.aichinese.service.account;

import static org.springframework.http.HttpStatus.UNAUTHORIZED;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.SecurityProperties;
import com.example.aichinese.dto.auth.RefreshTokenIssue;
import com.example.aichinese.entity.RefreshToken;
import com.example.aichinese.entity.User;
import com.example.aichinese.repository.RefreshTokenRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.util.TextUtils;

import jakarta.persistence.EntityManager;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class RefreshTokenService {

    private static final int MAX_RAW_TOKEN_LENGTH = 512;

    /**
     * A browser can present a cookie it has just rotated: the response with the new cookie never arrived (a page
     * reloaded while its session was being restored, a dropped connection), or two tabs sent the same cookie together.
     * Inside this window it gets another token of the same sign-in, while that sign-in lasts; a rotated token presented
     * later is treated as stolen.
     */
    public static final Duration ROTATION_GRACE_WINDOW = Duration.ofSeconds(30);

    private final RefreshTokenRepository refreshTokenRepository;
    private final UserRepository userRepository;
    private final SecurityProperties securityProperties;
    private final EntityManager entityManager;
    private final AdminSessions admins;

    /** Issues a new session; callers acquire the account write lock after BCrypt verification and hold it through this insert. */
    @Transactional
    public RefreshTokenIssue issue(User user, boolean persistent) {
        // Some internal callers retain a detached account between transactions. Reload roles before
        // classifying the sign-in. Never treat an unavailable lazy role collection as a learner.
        User current = entityManager.contains(user) ? user :
                userRepository.findWithRolesById(user.getId()).orElseThrow(RefreshTokenService::unauthorizedRefresh);
        return issue(current, persistent, false);
    }

    @Transactional
    RefreshTokenIssue issue(User user, boolean persistent, boolean verified) {
        String family = UUID.randomUUID().toString();
        admins.opened(user, family, verified);
        return saveToken(user, family, persistent, LocalDateTime.now()).issue();
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW, isolation = Isolation.READ_COMMITTED,
            noRollbackFor = ResponseStatusException.class)
    public RefreshSession rotate(String rawToken) {
        String token = TextUtils.trimToNull(rawToken);
        if (token == null || token.length() > MAX_RAW_TOKEN_LENGTH) {
            throw unauthorizedRefresh();
        }

        String currentHash = SecureTokens.sha256Hex(token);
        Long userId = refreshTokenRepository.findUserIdByTokenHash(currentHash)
                .orElseThrow(RefreshTokenService::unauthorizedRefresh);
        // Match password/email/logout/deletion: account first, then tokens, in a fresh REQUIRES_NEW persistence context.
        User user = userRepository.findWithWriteLockById(userId)
                .orElseThrow(RefreshTokenService::unauthorizedRefresh);
        RefreshToken current = refreshTokenRepository.findWithWriteLockByTokenHash(currentHash)
                .orElseThrow(RefreshTokenService::unauthorizedRefresh);
        LocalDateTime now = LocalDateTime.now();

        if (user.orderedRoleNames().anyMatch(com.example.aichinese.entity.enums.RoleName.ADMIN::equals)) {
            admins.check(userId, current.getFamilyId(), false, false);
        }
        if (current.getRotatedAt() != null) {
            if (now.isBefore(current.getRotatedAt().plus(ROTATION_GRACE_WINDOW))) {
                // The first replacement stays valid too, as the browser may keep either cookie. Signing out or changing
                // the password has ended the sign-in in the meantime when none of its tokens is active.
                if (!AccountGuards.isAvailable(user)
                        || !refreshTokenRepository.existsByUserIdAndFamilyIdAndRevokedAtIsNullAndExpiresAtAfter(
                                userId, current.getFamilyId(), now)) {
                    throw unauthorizedRefresh();
                }
                return new RefreshSession(user,
                        saveToken(user, current.getFamilyId(), current.isPersistent(), now).issue());
            }
            // Reuse of a rotated token: revoke every token of the same sign-in (SDD 3.4).
            revokeFamilyAndSession(current, now);
            throw unauthorizedRefresh();
        }
        if (current.getRevokedAt() != null || !current.getExpiresAt().isAfter(now)) {
            // Signed out, password changed or expired: not a replay, so the user's newer sessions stay signed in.
            throw unauthorizedRefresh();
        }

        if (!AccountGuards.isAvailable(user)) {
            revokeFamilyAndSession(current, now);
            throw unauthorizedRefresh();
        }

        SavedToken replacement = saveToken(user, current.getFamilyId(), current.isPersistent(), now);
        // The recorded end of a token cannot precede its creation, even if the clock steps back.
        LocalDateTime endedAt = now.isBefore(current.getCreatedAt()) ? current.getCreatedAt() : now;
        current.setRotatedAt(endedAt);
        current.setRevokedAt(endedAt);
        current.setReplacedByTokenHash(replacement.tokenHash());
        return new RefreshSession(user, replacement.issue());
    }

    /**
     * Signs one browser out (Account › This device): its sign-in's rotation chain is revoked, so its refresh cookie
     * and access tokens stop working; the account's other sessions stay signed in.
     *
     * @return the number of active refresh tokens revoked for this browser session
     */
    @Transactional
    public int endSession(User user, String sessionId) {
        return refreshTokenRepository.revokeActiveTokenFamilyOfUser(user.getId(), sessionId, LocalDateTime.now());
    }

    /** When the browser session started: the first token of its rotation chain; null once its tokens were removed. */
    @Transactional(readOnly = true)
    public LocalDateTime sessionStartedAt(Long userId, String sessionId) {
        return refreshTokenRepository.findSessionStart(userId, sessionId);
    }

    /** Bumps the session version (existing bearer tokens stop working) and revokes the user's refresh tokens. */
    @Transactional
    public void invalidateSessions(User user) {
        advanceSessionVersion(user);
        refreshTokenRepository.revokeActiveTokensForUser(user.getId(), LocalDateTime.now());
    }

    /** Account deletion: bearer tokens stop working and all refresh tokens are removed. */
    @Transactional
    public void removeSessions(User user) {
        advanceSessionVersion(user);
        refreshTokenRepository.deleteByUserId(user.getId());
    }

    /**
     * Revokes active tokens of the sign-in family. Advances {@code sessionVersion} only when at least one active token
     * was revoked, so replaying an already-revoked rotated token cannot repeatedly thrash other active sessions.
     */
    private void revokeFamilyAndSession(RefreshToken refreshToken, LocalDateTime now) {
        User user = refreshToken.getUser();
        int revoked = refreshTokenRepository.revokeActiveTokenFamilyOfUser(user.getId(), refreshToken.getFamilyId(), now);
        if (revoked > 0) {
            if (user.orderedRoleNames().anyMatch(com.example.aichinese.entity.enums.RoleName.ADMIN::equals)) {
                org.slf4j.LoggerFactory.getLogger(RefreshTokenService.class).warn("MS_ADMIN_SECURITY event=ADMIN_SESSION_REPLAY");
            }
            advanceSessionVersion(user);
        }
    }

    /** Stores a new token of the browser session {@code sessionId} (its hash; the raw value is for the cookie). */
    private SavedToken saveToken(User user, String sessionId, boolean persistent, LocalDateTime now) {
        String rawToken = SecureTokens.newRawToken();
        String tokenHash = SecureTokens.sha256Hex(rawToken);
        Duration ttl = Duration.ofMillis(securityProperties.refreshTokenExpiration());
        RefreshToken token = new RefreshToken();
        token.setUser(user);
        token.setTokenHash(tokenHash);
        token.setFamilyId(sessionId);
        token.setCreatedAt(now);
        token.setUpdatedAt(now);
        token.setExpiresAt(now.plus(ttl));
        token.setPersistent(persistent);
        refreshTokenRepository.save(token);
        return new SavedToken(new RefreshTokenIssue(rawToken, ttl, persistent, sessionId), tokenHash);
    }

    private record SavedToken(RefreshTokenIssue issue, String tokenHash) {
    }

    private void advanceSessionVersion(User user) {
        // The query flushes the caller's password/status edits and increments under the DB update lock. Refresh
        // Hibernate's L1 snapshot so JWT issuance sees the new sessionVersion without a redundant commit-time UPDATE.
        userRepository.incrementSessionVersion(user.getId(), LocalDateTime.now());
        entityManager.refresh(user);
    }

    private static ResponseStatusException unauthorizedRefresh() {
        return new ResponseStatusException(UNAUTHORIZED, "Refresh session is invalid or expired.");
    }

    public record RefreshSession(User user, RefreshTokenIssue refreshToken) {
    }
}
