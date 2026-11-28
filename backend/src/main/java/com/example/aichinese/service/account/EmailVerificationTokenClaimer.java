package com.example.aichinese.service.account;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.LocalDateTime;
import java.util.function.BiPredicate;

import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.User;
import com.example.aichinese.entity.base.OneTimeUserToken;
import com.example.aichinese.repository.OneTimeUserTokenRepository;
import com.example.aichinese.service.SecureTokens;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityNotFoundException;
import jakarta.persistence.LockModeType;
import lombok.RequiredArgsConstructor;

/**
 * Shared single-use token claim flow for e-mail verification links (sign-up confirmation and e-mail change):
 * look up by SHA-256 hash, write-lock the owning account first, refresh the token row to observe concurrent
 * retirement/deletion, validate availability and expiry, and atomically consume the token.
 */
@Component
@RequiredArgsConstructor
class EmailVerificationTokenClaimer {

    private static final String INVALID_LINK = "This confirmation link is invalid or has already been used.";

    private final EntityManager entityManager;

    record Claimed<T extends OneTimeUserToken>(T token, User user, LocalDateTime claimedAt) {
    }

    <T extends OneTimeUserToken> Claimed<T> claim(
            OneTimeUserTokenRepository<T> repository,
            String rawToken,
            String expiredMessage) {
        return claim(repository, rawToken, (user, token) -> true, expiredMessage);
    }

    <T extends OneTimeUserToken> Claimed<T> claim(
            OneTimeUserTokenRepository<T> repository,
            String rawToken,
            BiPredicate<User, T> isStillValid,
            String expiredMessage) {
        T token = repository.findByTokenHash(SecureTokens.sha256Hex(rawToken.strip()))
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, INVALID_LINK));
        User user = token.getUser();
        // All security writes lock the account before claiming or retiring its tokens.
        entityManager.refresh(user, LockModeType.PESSIMISTIC_WRITE);
        if (!AccountGuards.isAvailable(user)) {
            throw new ResponseStatusException(BAD_REQUEST, INVALID_LINK);
        }
        try {
            entityManager.refresh(token);
        } catch (EntityNotFoundException deleted) {
            throw new ResponseStatusException(BAD_REQUEST, INVALID_LINK, deleted);
        }
        LocalDateTime now = LocalDateTime.now();
        if (token.getUsedAt() != null || !isStillValid.test(user, token)) {
            throw new ResponseStatusException(BAD_REQUEST, INVALID_LINK);
        }
        if (!token.getExpiresAt().isAfter(now)) {
            throw new ResponseStatusException(BAD_REQUEST, expiredMessage);
        }
        // Consume atomically so a retired or replayed link can never proceed.
        if (repository.consumeActiveToken(token.getId(), now) != 1) {
            throw new ResponseStatusException(BAD_REQUEST, INVALID_LINK);
        }
        return new Claimed<>(token, user, now);
    }
}
