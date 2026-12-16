package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.dto.admin.AdminAnalyticsResponse.UserCounts;
import com.example.aichinese.dto.admin.AdminUserListItemResponse;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;

import jakarta.persistence.LockModeType;

public interface UserRepository extends JpaRepository<User, Long> {

    @Query("select exists (select 1 from User u where u.email = lower(:email))")
    boolean existsByEmailIgnoreCase(@Param("email") String email);

    @Query("select u from User u where u.email = lower(:email)")
    Optional<User> findByEmail(@Param("email") String email);

    @Query("select distinct u from User u left join fetch u.roles where u.email = lower(:email)")
    Optional<User> findByEmailWithRoles(@Param("email") String email);

    /** Read the account, roles and live browser session in a single database snapshot. */
    @Query("""
            select u from User u left join fetch u.roles
            where u.email = :email and exists (
                select 1 from RefreshToken t
                where t.user = u and t.familyId = :sessionId and t.revokedAt is null and t.expiresAt > :now
            )
            """)
    Optional<User> findSessionAccount(@Param("email") String email, @Param("sessionId") String sessionId,
            @Param("now") LocalDateTime now);

    @Lock(LockModeType.PESSIMISTIC_READ)
    Optional<User> findWithReadLockById(Long id);

    /** Write-locks only the user row (leaving roles lazy/unlocked so concurrent learners do not block each other). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<User> findWithWriteLockById(Long id);

    /** Locks a batch of user rows in deterministic ascending id order so concurrent account deletions cannot deadlock. */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select u from User u where u.id in :ids order by u.id asc")
    List<User> findWithReadLockByIdInOrderByIdAsc(@Param("ids") Collection<Long> ids);

    /**
     * Increments the stored value directly under the DB update lock, including when the caller read an older account
     * before another revocation. The bulk update also advances the admin edit version at DATETIME(6) precision.
     * Omits {@code clearAutomatically} so callers holding a managed {@code User} must call
     * {@code entityManager.refresh(user)} before reading {@code sessionVersion}.
     */
    @Modifying(flushAutomatically = true)
    @Query(value = """
            update users set session_version = session_version + 1,
                updated_at = greatest(updated_at + interval 1 microsecond, :now)
            where id = :id
            """, nativeQuery = true)
    void incrementSessionVersion(@Param("id") Long id, @Param("now") LocalDateTime now);

    /** Each account counts once in the total and once in each of its current roles. */
    @Query("""
            select new com.example.aichinese.dto.admin.AdminAnalyticsResponse$UserCounts(
                count(distinct u.id),
                count(r.id) filter (where r.name = STUDENT),
                count(r.id) filter (where r.name = ADMIN))
            from User u join u.roles r where u.deletedAt is null
            """)
    UserCounts countCurrentAccounts();

    @Query("select distinct u from User u left join fetch u.roles where u.id = :id")
    Optional<User> findWithRolesById(@Param("id") Long id);

    String ADMIN_USER_FILTERS = """
            from User u
            where u.deletedAt is null
              and (:roleName is null or exists (select 1 from u.roles role where role.name = :roleName))
              and (:keyword is null
                   or locate(:keyword, lower(u.displayName)) > 0
                   or locate(:keyword, collate(lower(u.email) as utf8mb4_0900_ai_ci)) > 0)
              and (:active is null or u.active = :active)
            """;

    /** A role filter matches either role. Always display the primary role, with ADMIN first as on sign-in. */
    @Query(value = """
            select new com.example.aichinese.dto.admin.AdminUserListItemResponse(
                u.id, u.displayName, u.email,
                (select r.name from u.roles r order by case when r.name = ADMIN then 0 else 1 end limit 1),
                u.active, u.createdAt)
            """ + ADMIN_USER_FILTERS, countQuery = "select count(u) " + ADMIN_USER_FILTERS)
    Page<AdminUserListItemResponse> findAdminUsers(
            @Param("roleName") RoleName roleName,
            @Param("keyword") String keyword,
            @Param("active") Boolean active,
            Pageable pageable);

    @EntityGraph(attributePaths = { "roles" })
    @Query("select distinct u from User u join u.roles r where r.name = :roleName and u.deletedAt is null order by u.id asc")
    List<User> findAllByRoleName(@Param("roleName") RoleName roleName);

    @Query("select u.id from User u join u.roles r where r.name = :roleName and u.active = true and u.deletedAt is null")
    List<Long> findActiveIdsByRoleName(@Param("roleName") RoleName roleName);

    @Query("""
            select distinct u from User u join u.roles r
            where r.name = com.example.aichinese.entity.enums.RoleName.ADMIN
              and u.active = true and u.deletedAt is null and u.notifyReviewQueues = true
            """)
    List<User> findActiveDigestAdmins();

    /** Bounded 15-minute bucket count for platform-day registration aggregation across arbitrary timezones and DST. */
    interface QuarterHourCount {
        LocalDateTime getBucket();
        long getCount();
    }

    /**
     * Counts accounts created in [start, end) grouped into 15-minute server-local buckets (at most 96 rows/day,
     * covering every timezone offset including half/quarter-hour offsets and DST without loading all rows into heap).
     */
    @Query(value = """
            select timestamp(date(u.created_at), maketime(hour(u.created_at), floor(minute(u.created_at) / 15) * 15, 0)) as bucket,
                   count(*) as count
            from users u
            where u.created_at >= :start and u.created_at < :end
              and u.deleted_at is null
            group by bucket
            """, nativeQuery = true)
    List<QuarterHourCount> countCreatedByQuarterHourBetween(
            @Param("start") LocalDateTime start, @Param("end") LocalDateTime end);
}
