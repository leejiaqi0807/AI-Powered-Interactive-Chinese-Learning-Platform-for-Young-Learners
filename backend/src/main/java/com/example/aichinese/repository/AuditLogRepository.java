package com.example.aichinese.repository;

import java.time.LocalDateTime;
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

    /** Changes to a single target hold its row lock. Insert order survives clock corrections between decisions. */
    @EntityGraph(attributePaths = { "actorUser" })
    Optional<AuditLog> findFirstByTargetTypeAndTargetIdAndActionTypeOrderByIdDesc(
            String targetType, Long targetId, String actionType);

    record Action(long id, String type, LocalDateTime at) {
    }

    /** Only the transition and its time. Order by id since two decisions can share a clock tick. */
    @Query("""
            select a.id, a.actionType, a.createdAt from AuditLog a
            where a.targetType = :targetType and a.targetId = :targetId and a.actionType in :actions
            order by a.id desc
            """)
    List<Action> findRecentActions(@Param("targetType") String targetType, @Param("targetId") Long targetId,
            @Param("actions") Collection<String> actions, Pageable pageable);

    /** The latest entry of one action (the platform settings' "last changed"). */
    @EntityGraph(attributePaths = { "actorUser" })
    Optional<AuditLog> findFirstByActionTypeOrderByIdDesc(String actionType);

    /** An address its account proved to be its own by opening a mailed link. */
    record ConfirmedAddress(String email, LocalDateTime since) {
        @Override
        public String toString() {
            return "ConfirmedAddress[since=" + since + "]";
        }
    }

    String CONFIRMED_ADDRESSES = """
            from AuditLog a
            where a.actorUser.id = :userId and a.actionType in ('EMAIL_CONFIRMED', 'EMAIL_CHANGED')
            """;

    @Query("select exists (select 1 " + CONFIRMED_ADDRESSES + ")")
    boolean hasConfirmedAddress(@Param("userId") Long userId);

    /**
     * Each address was given up when the next was confirmed. The initial confirmation used to be logged after
     * commit, so its id can follow a later change. Address changes themselves are serialized by the account lock.
     */
    @Query("""
            select new com.example.aichinese.repository.AuditLogRepository$ConfirmedAddress(a.actorEmail, a.createdAt)
            """ + CONFIRMED_ADDRESSES + """
            order by case when a.actionType = 'EMAIL_CONFIRMED' then 0 else 1 end, a.id
            """)
    List<ConfirmedAddress> findConfirmedAddresses(@Param("userId") Long userId);

    record AddressRelease(String email, LocalDateTime at) {
        @Override
        public String toString() {
            return "AddressRelease[at=" + at + "]";
        }
    }

    /**
     * A confirmed address can pass between accounts. Pair each other owner's confirmation with their first
     * subsequent change, including a legacy signup confirmation logged after that change.
     */
    @Query("""
            select new com.example.aichinese.repository.AuditLogRepository$AddressRelease(a.actorEmail, replacement.createdAt)
            from AuditLog a join AuditLog replacement on replacement.actorUser = a.actorUser
            where a.actorUser.id <> :userId and a.actionType in ('EMAIL_CONFIRMED', 'EMAIL_CHANGED')
              and collate(a.actorEmail as utf8mb4_0900_bin) in :emails
              and replacement.id = (select min(c.id) from AuditLog c
                  where c.actorUser = a.actorUser and c.actionType = 'EMAIL_CHANGED'
                    and (a.actionType = 'EMAIL_CONFIRMED' or c.id > a.id))
            """)
    List<AddressRelease> findOtherAddressReleases(@Param("userId") Long userId, @Param("emails") Collection<String> emails);

    /** Deletion needs every spelling of an address or name, including accents ignored by the audit table's collation. */
    @Query("select distinct collate(a.actorEmail as utf8mb4_0900_bin) from AuditLog a"
            + " where a.actorUser.id = :userId and a.actorEmail is not null")
    List<String> findActorEmails(@Param("userId") Long userId);

    /** Every name a record has had in the entries about it. */
    @Query("select distinct collate(a.targetLabel as utf8mb4_0900_bin) from AuditLog a"
            + " where a.targetType = :targetType and a.targetId = :targetId and a.targetLabel is not null")
    List<String> findTargetLabels(@Param("targetType") String targetType, @Param("targetId") Long targetId);

    // Account deletion: the only edit an entry ever gets is losing a deleted account's personal data.

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("update AuditLog a set a.actorEmail = :anonymousEmail where a.actorUser.id = :userId")
    void anonymiseActorEmail(@Param("userId") Long userId, @Param("anonymousEmail") String anonymousEmail);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("update AuditLog a set a.targetLabel = :anonymousLabel where a.targetType = :targetType and a.targetId = :targetId")
    void anonymiseTargetLabel(
            @Param("targetType") String targetType,
            @Param("targetId") Long targetId,
            @Param("anonymousLabel") String anonymousLabel);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update AuditLog a set a.targetLabel = :anonymousLabel
            where a.targetType = :targetType and collate(a.targetLabel as utf8mb4_0900_bin) = :email
                and (:since is null or a.createdAt >= :since) and (:until is null or a.createdAt < :until)
            """)
    void anonymiseTargetLabelByEmail(
            @Param("targetType") String targetType,
            @Param("email") String email,
            @Param("since") LocalDateTime since,
            @Param("until") LocalDateTime until,
            @Param("anonymousLabel") String anonymousLabel);

    /** What an admin wrote about the account (why it was deactivated) may name its owner. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = """
            update audit_logs set reason = regexp_replace(reason, :identifiers, '…', 1, 0, 'i')
            where target_type = :targetType and target_id = :targetId and reason is not null
            """, nativeQuery = true)
    void anonymiseReason(@Param("targetType") String targetType, @Param("targetId") Long targetId,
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
    void anonymiseSupportTargetLabels(
            @Param("targetType") String targetType,
            @Param("requestIds") Collection<Long> requestIds);
}
