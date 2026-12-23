package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.AuditLog;

public interface AuditLogRepository extends JpaRepository<AuditLog, Long> {

    /** Every action type that occurs in the log, for the audit log's Action filter. */
    @Query("select distinct a.actionType from AuditLog a order by a.actionType")
    List<String> findDistinctActionTypes();

    /** The latest entries about one target matching specific actions, newest first. */
    @EntityGraph(attributePaths = { "actorUser" })
    List<AuditLog> findByTargetTypeAndTargetIdAndActionTypeInOrderByIdDesc(
            String targetType, Long targetId, Collection<String> actionTypes, Pageable pageable);

    /** Changes to one account hold its row lock. Insert order survives clock corrections between decisions. */
    @EntityGraph(attributePaths = { "actorUser" })
    Optional<AuditLog> findFirstByTargetTypeAndTargetIdAndActionTypeOrderByIdDesc(
            String targetType, Long targetId, String actionType);

    /** Status transitions only, newest first by monotonic id, independent of clock skew or unrelated events since. */
    @Query("""
            select a.actionType from AuditLog a
            where a.targetType = :targetType and a.targetId = :targetId and a.actionType in :actions
            order by a.id desc
            """)
    List<String> findRecentActions(@Param("targetType") String targetType, @Param("targetId") Long targetId,
            @Param("actions") Collection<String> actions, Pageable pageable);

    /** The latest entry of one action (the platform settings' "last changed"). */
    @EntityGraph(attributePaths = { "actorUser" })
    Optional<AuditLog> findFirstByActionTypeOrderByIdDesc(String actionType);

    // Account deletion: the only edit an entry ever gets is losing a deleted account's personal data.

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("update AuditLog a set a.actorEmail = :anonymousEmail where a.actorUser.id = :userId")
    int anonymiseActorEmail(@Param("userId") Long userId, @Param("anonymousEmail") String anonymousEmail);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("update AuditLog a set a.targetLabel = :anonymousLabel where a.targetType = :targetType and a.targetId = :targetId")
    int anonymiseTargetLabel(
            @Param("targetType") String targetType,
            @Param("targetId") Long targetId,
            @Param("anonymousLabel") String anonymousLabel);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update AuditLog a set a.targetLabel = :anonymousLabel
            where a.targetType = :targetType and collate(a.targetLabel as utf8mb4_0900_bin) = :email
            """)
    int anonymiseTargetLabelByEmail(
            @Param("targetType") String targetType,
            @Param("email") String email,
            @Param("anonymousLabel") String anonymousLabel);

    /** What an admin wrote about the account (why it was deactivated) may name its owner. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = """
            update audit_logs set reason = regexp_replace(reason, :identifiers, '…', 1, 0, 'i')
            where target_type = :targetType and target_id = :targetId and reason is not null
            """, nativeQuery = true)
    int anonymiseReason(@Param("targetType") String targetType, @Param("targetId") Long targetId,
            @Param("identifiers") String identifiers);

    /**
     * Replaces every support-request audit target label for {@code requestIds} with {@code #<number>} in one statement.
     * Must run before those {@code SupportRequest} rows are deleted.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update AuditLog a
            set a.targetLabel = concat('#', (select s.number from SupportRequest s where s.id = a.targetId))
            where a.targetType = :targetType and a.targetId in :requestIds
            """)
    int anonymiseSupportTargetLabels(
            @Param("targetType") String targetType,
            @Param("requestIds") Collection<Long> requestIds);
}
