package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.dto.admin.AdminInviteResponse;
import com.example.aichinese.entity.AdminInvite;

import jakarta.persistence.LockModeType;

public interface AdminInviteRepository extends JpaRepository<AdminInvite, Long> {

    String PENDING = """
            select new com.example.aichinese.dto.admin.AdminInviteResponse(i.id, i.email, i.updatedAt, i.expiresAt)
            from AdminInvite i
            where i.acceptedAt is null and i.cancelledAt is null and i.expiresAt > :now
              and not exists (select 1 from User u where u.email = i.email)
            """;

    @Query(PENDING + " and i.id = :id")
    Optional<AdminInviteResponse> findPendingById(@Param("id") Long id, @Param("now") LocalDateTime now);

    Optional<AdminInvite> findByTokenHash(String tokenHash);

    /** The unique unaccepted invite for this email, including expired or cancelled invites that can be resent. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<AdminInvite> findLockedByEmailAndAcceptedAtIsNull(String email);

    /**
     * Invites that can still be accepted, the most recently sent first (sending again replaces the link). With an earlier
     * {@code now} also those that have expired since then.
     */
    @Query(PENDING + " order by i.updatedAt desc, i.id desc")
    List<AdminInviteResponse> findPending(@Param("now") LocalDateTime now);

    /** Cancels any open invite for an address that has now been registered or claimed by an account. */
    @Modifying(flushAutomatically = true)
    @Query("update AdminInvite i set i.cancelledAt = :at"
            + " where i.email = :email and i.acceptedAt is null and i.cancelledAt is null and i.expiresAt > :at")
    int cancelOpenForEmail(@Param("email") String email, @Param("at") LocalDateTime at);

    /**
     * Removes unaccepted invites for a confirmed address of a deleted account, so it cannot linger or resurface. An
     * invite sent after {@code until}, when the account gave the address up, is somebody else's.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from AdminInvite i"
            + " where i.email = :email and i.acceptedAt is null and (:until is null or i.updatedAt < :until)")
    int deleteUnacceptedByEmail(@Param("email") String email, @Param("until") LocalDateTime until);

    /**
     * Cancels an invite that is still waiting. A bulk update, so the invite's updated_at (when it was last sent) stays
     * as it is: an Undo then lists the invite exactly as before. Deliberately omits {@code clearAutomatically} so the
     * caller's locked acting admin entity stays managed for audit logging.
     */
    @Modifying(flushAutomatically = true)
    @Query("update AdminInvite i set i.cancelledAt = :at"
            + " where i.id = :id and i.acceptedAt is null and i.cancelledAt is null")
    int markCancelled(@Param("id") Long id, @Param("at") LocalDateTime at);

    /**
     * Accepts the invite of a link once, while that link still works (not accepted, cancelled, replaced by a newer
     * sending or expired), even if it changed after it was read.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("update AdminInvite i set i.acceptedAt = :at where i.tokenHash = :tokenHash"
            + " and i.acceptedAt is null and i.cancelledAt is null and i.expiresAt > :at")
    int markAccepted(@Param("tokenHash") String tokenHash, @Param("at") LocalDateTime at);

    /**
     * Takes a cancel back; a bulk update for the same reason as {@link #markCancelled}, likewise keeping the caller's
     * managed admin entity attached.
     */
    @Modifying(flushAutomatically = true)
    @Query("update AdminInvite i set i.cancelledAt = null"
            + " where i.id = :id and i.acceptedAt is null and i.cancelledAt is not null")
    int clearCancelled(@Param("id") Long id);
}
