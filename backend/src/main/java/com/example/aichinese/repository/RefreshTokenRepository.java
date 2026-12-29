package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.RefreshToken;

import jakarta.persistence.LockModeType;

public interface RefreshTokenRepository extends JpaRepository<RefreshToken, Long> {

    /** The recorded end of a session cannot precede creation even if the clock steps back. */
    String REVOKE_ACTIVE_FOR_USER = """
            update RefreshToken t
            set t.revokedAt = greatest(t.createdAt, :now), t.updatedAt = greatest(t.createdAt, :now)
            where t.user.id = :userId and t.revokedAt is null
            """;

    /** Resolve ownership without taking a token lock ahead of the account lock. */
    @Query("select t.user.id from RefreshToken t where t.tokenHash = :tokenHash")
    Optional<Long> findUserIdByTokenHash(@Param("tokenHash") String tokenHash);

    /** Write-locks the refresh-token row after the owning account is already write-locked ({@code users -> refresh_tokens}). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<RefreshToken> findWithWriteLockByTokenHash(String tokenHash);

    /** Omits {@code clearAutomatically} because callers keep mutating the managed {@code User} afterward. */
    @Modifying(flushAutomatically = true)
    @Query(REVOKE_ACTIVE_FOR_USER)
    void revokeActiveTokensForUser(@Param("userId") Long userId, @Param("now") LocalDateTime now);

    /**
     * The user's tokens of one sign-in's rotation chain: that browser signs out, or the whole sign-in is revoked.
     * Omits {@code clearAutomatically} so the caller's managed {@code User} stays attached.
     */
    @Modifying(flushAutomatically = true)
    @Query(REVOKE_ACTIVE_FOR_USER + "and t.familyId = :familyId")
    int revokeActiveTokenFamilyOfUser(
            @Param("userId") Long userId,
            @Param("familyId") String familyId,
            @Param("now") LocalDateTime now);

    boolean existsByUserIdAndFamilyIdAndRevokedAtIsNullAndExpiresAtAfter(
            Long userId, String familyId, LocalDateTime now);

    /**
     * Current-read check for an active browser session under a shared or exclusive lock on the account
     * (matching the {@code users -> refresh_tokens} lock order of logout and rotation). {@code PESSIMISTIC_READ}
     * bypasses a REPEATABLE READ snapshot so a single-browser sign-out committed concurrently is always seen.
     * Concurrent tabs can have several live replacements. One is enough to establish that the family is active.
     */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("""
            select t.id from RefreshToken t
            where t.user.id = :userId
              and t.familyId = :familyId
              and t.revokedAt is null
              and t.expiresAt > :now
            order by t.id desc limit 1
            """)
    Optional<Long> findActiveSessionTokenIdLocked(
            @Param("userId") Long userId,
            @Param("familyId") String familyId,
            @Param("now") LocalDateTime now);

    /** Rotation serializes on the account. The first token keeps the sign-in time even if the clock steps back. */
    @Query("""
            select t.createdAt from RefreshToken t
            where t.user.id = :userId and t.familyId = :familyId
            order by t.id limit 1
            """)
    LocalDateTime findSessionStart(@Param("userId") Long userId, @Param("familyId") String familyId);

    /**
     * Up to {@code limit} tokens of ended sign-ins, locked: every token of the sign-in expired before {@code now}. Until
     * then its rotated tokens stay, because presenting one again reveals a stolen cookie, and the first one holds the
     * time of the sign-in. Rows that another transaction holds are left for the next run.
     */
    @Query(value = """
            select t.id from refresh_tokens t
            where t.expires_at < :now and not exists (
                select 1 from refresh_tokens live
                where live.user_id = t.user_id and live.family_id = t.family_id and live.expires_at >= :now)
            order by t.expires_at limit :limit
            for update of t skip locked
            """, nativeQuery = true)
    List<Long> lockEnded(@Param("now") LocalDateTime now, @Param("limit") int limit);

    /** Omits {@code clearAutomatically} because account deletion continues mutating the managed {@code User}. */
    @Modifying(flushAutomatically = true)
    @Query("delete from RefreshToken t where t.user.id = :userId")
    void deleteByUserId(@Param("userId") Long userId);
}
