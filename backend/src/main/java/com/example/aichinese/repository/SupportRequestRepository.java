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

import com.example.aichinese.entity.SupportRequest;
import com.example.aichinese.entity.enums.SupportRequestStatus;

import jakarta.persistence.LockModeType;

public interface SupportRequestRepository extends JpaRepository<SupportRequest, Long> {

    /** What deleting an account removes: the requests sent while signed in to it. */
    @Query("select r.id from SupportRequest r where r.requester.id = :userId")
    List<Long> findIdsByRequesterId(@Param("userId") Long userId);

    /**
     * What else it removes: the requests sent through the public Help page from an address the account confirmed, until
     * it gave the address up ({@code until} is null for the address it still has). Addresses are stored in lowercase;
     * the indexed comparison finds candidates, then the binary comparison checks the exact mailbox spelling (accents
     * included).
     */
    @Query("""
            select r.id from SupportRequest r
            where r.requester is null and r.requesterEmail = :email
                and collate(r.requesterEmail as utf8mb4_0900_bin) = :email
                and (:until is null or r.createdAt < :until)
            """)
    List<Long> findVisitorIdsSentFrom(@Param("email") String email, @Param("until") LocalDateTime until);

    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select r.id from SupportRequest r where r.id = :id")
    Optional<Long> findIdWithReadLock(@Param("id") Long id);

    @EntityGraph(attributePaths = { "requester" })
    Optional<SupportRequest> findDetailedById(Long id);

    Page<SupportRequest> findByRequesterId(Long requesterId, Pageable pageable);

    Optional<SupportRequest> findByRequesterIdAndNumber(Long requesterId, int number);

    /** The open requests whose requesters have waited longest (the dashboard's short list). */
    @EntityGraph(attributePaths = { "requester" })
    List<SupportRequest> findByStatusOrderByWaitingSinceAscIdAsc(SupportRequestStatus status, Pageable pageable);

    /** A literal search: the request's number, its subject, or who sent it. A null {@code keyword} matches all. */
    String SEARCH = """
             (:keyword is null or cast(r.number as string) = :number
                 or locate(:keyword, lower(r.subject)) > 0
                 or locate(:keyword, lower(coalesce(requester.email, r.requesterEmail))) > 0
                 or locate(:keyword, lower(requester.displayName)) > 0)
            """;

    /** One status of the admin queue, in the order of {@code pageable}. */
    @EntityGraph(attributePaths = { "requester" })
    @Query("select r from SupportRequest r left join r.requester requester where r.status = :status and" + SEARCH)
    List<SupportRequest> findQueue(@Param("status") SupportRequestStatus status, @Param("keyword") String keyword,
            @Param("number") String number, Pageable pageable);

    long countByStatus(SupportRequestStatus status);

    interface StatusCount {
        SupportRequestStatus getStatus();
        long getCount();
    }

    @Query("select r.status as status, count(r) as count from SupportRequest r left join r.requester requester where"
            + SEARCH + " group by r.status")
    List<StatusCount> groupByStatus(@Param("keyword") String keyword, @Param("number") String number);

    @Query("select coalesce(max(r.number), 0) from SupportRequest r")
    int findHighestNumber();

    /** Bounded keyset slice of answered requests past their auto-close deadline, in ascending id order. */
    @Query("""
            select r.id from SupportRequest r
            where r.status = com.example.aichinese.entity.enums.SupportRequestStatus.ANSWERED
              and r.closesAt <= :now
              and r.id > :afterId
            order by r.id asc
            """)
    List<Long> findExpiredIdsAfter(
            @Param("now") LocalDateTime now, @Param("afterId") Long afterId, Pageable pageable);

    /** Acquires primary-key write locks in ascending id order for account deletion. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r.id from SupportRequest r where r.id in :ids order by r.id asc")
    List<Long> lockIdsInOrder(@Param("ids") Collection<Long> ids);

    /**
     * Lock by primary key in the same order as account deletion. Recheck the deadline in the write itself:
     * a reply can extend it after the candidate query. MySQL evaluates solved_at before clearing closes_at.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = """
            update support_requests force index (primary)
            set request_status = 'SOLVED', solved_at = closes_at, closed_by = 'AUTO', closes_at = null,
                updated_at = greatest(updated_at + interval 1 microsecond, :now)
            where id in (:ids) and request_status = 'ANSWERED' and closes_at <= :now
            order by id
            """, nativeQuery = true)
    void closeExpired(@Param("ids") Collection<Long> ids, @Param("now") LocalDateTime now);
}
