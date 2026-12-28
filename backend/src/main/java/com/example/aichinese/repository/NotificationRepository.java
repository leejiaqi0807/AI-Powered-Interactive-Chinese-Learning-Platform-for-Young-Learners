package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.dto.communication.NotificationPageResponse;
import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.enums.NotificationStatus;
import com.example.aichinese.entity.enums.NotificationType;

import jakarta.persistence.LockModeType;

public interface NotificationRepository extends JpaRepository<Notification, Long> {

    /** The user's notifications of one status (any when {@code status} is null), in the page's order. */
    @Query("""
            select notification
            from Notification notification
            where notification.user.id = :userId
              and (:status is null or notification.notificationStatus = :status)
            """)
    List<Notification> findByUserIdAndStatus(
            @Param("userId") Long userId,
            @Param("status") NotificationStatus status,
            Pageable pageable);

    @Query("""
            select count(n.id) filter (where n.notificationStatus = READ),
                   count(n.id) filter (where n.notificationStatus = UNREAD)
            from Notification n where n.user.id = :userId
            """)
    NotificationPageResponse.Counts countByStatus(@Param("userId") Long userId);

    @Query("select count(n.id) from Notification n where n.user.id = :userId and n.notificationStatus = UNREAD")
    long countUnread(@Param("userId") Long userId);

    boolean existsByUserIdAndNotificationType(Long userId, NotificationType notificationType);

    /** Locks this row alone: a derived query would join the user and lock the account as well. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select n from Notification n where n.id = :id and n.user.id = :userId")
    Optional<Notification> findLockedByIdAndUserId(@Param("id") Long id, @Param("userId") Long userId);

    /** Bounded ascending slice of the user's notification ids for deterministic primary-key locking. */
    @Query("""
            select n.id from Notification n
            where n.user.id = :userId and (:status is null or n.notificationStatus = :status) and n.id > :afterId
            order by n.id asc
            """)
    List<Long> findIdsByUserIdAfter(
            @Param("userId") Long userId,
            @Param("status") NotificationStatus status,
            @Param("afterId") Long afterId,
            Pageable pageable);

    /** One learner's notifications about the lessons of a class. */
    @Query("""
            select n.id from Notification n join Lesson lesson on lesson.id = n.targetId
            where n.user.id = :userId and n.targetType = :lessonType and lesson.module.coursePackage.id = :classId
            order by n.id asc
            """)
    List<Long> findIdsAboutLessonsOfClass(
            @Param("userId") Long userId, @Param("lessonType") String lessonType, @Param("classId") Long classId);

    /** Everyone's notifications about these records (they name the account that made them). */
    @Query("select n.id from Notification n where n.targetType = :targetType and n.targetId in :targetIds order by n.id asc")
    List<Long> findIdsByTarget(@Param("targetType") String targetType, @Param("targetIds") Collection<Long> targetIds);

    /** Only the Revision lists emptied by this correction, across both Practice and Learn. */
    @Query("""
            select n.id from Notification n
            where n.notificationType = MISTAKES_TO_REVIEW and (n.notificationStatus = UNREAD or n.readUndoable)
              and n.user.id in (
                  select m.student.user.id from LearningMistake m
                  where m.itemRef in :itemRefs and m.clearedAt = :clearedAt
                    and not exists (select 1 from LearningMistake other
                                    where other.student = m.student and other.clearedAt is null))
            order by n.id
            """)
    List<Long> findObsoleteReviewReminders(@Param("itemRefs") Collection<String> itemRefs,
            @Param("clearedAt") LocalDateTime clearedAt);

    /** Check ownership before taking any write locks. */
    @Query("""
            select n.id from Notification n
            where n.user.id = :userId and n.readUndoable and n.id in :ids
            order by n.id asc
            """)
    List<Long> findReadIds(@Param("userId") Long userId, @Param("ids") Collection<Long> ids);

    /** The record might have been withdrawn, replaced, or restored since the ownership check. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select n.id from Notification n
            where n.id in :ids and n.notificationStatus = READ and n.readUndoable
            order by n.id asc
            """)
    List<Long> lockUndoableIdsInOrder(@Param("ids") Collection<Long> ids);

    /**
     * Acquires primary-key write locks in strictly ascending id order so concurrent bulk marks and account deletions
     * cannot form AB-BA deadlocks or depend on secondary-index scan order. Ownership is immutable and checked
     * when selecting the ids. The locking read checks the current status after waiting for concurrent edits.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select n.id from Notification n
            where n.id in :ids and (:status is null or n.notificationStatus = :status)
            order by n.id asc
            """)
    List<Long> lockIdsInOrder(@Param("ids") Collection<Long> ids, @Param("status") NotificationStatus status);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update Notification n set n.notificationStatus = READ, n.readAt = :now, n.updatedAt = :now, n.readUndoable = true
            where n.id in :ids
            """)
    void markLockedRead(@Param("ids") Collection<Long> ids, @Param("now") LocalDateTime now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update Notification n set n.notificationStatus = UNREAD, n.readAt = null, n.updatedAt = :now, n.readUndoable = false
            where n.id in :ids
            """)
    void markLockedUnread(@Param("ids") Collection<Long> ids, @Param("now") LocalDateTime now);

    /** Both an unread message and an undoable read are superseded by the next one. */
    @Query("select n.id from Notification n where n.user.id in :userIds and n.targetType = :targetType"
            + " and n.targetId = :targetId and n.title = :title and (n.notificationStatus = UNREAD or n.readUndoable)"
            + " order by n.id")
    List<Long> findReplaceableIds(@Param("userIds") Collection<Long> userIds, @Param("targetType") String targetType,
            @Param("targetId") Long targetId, @Param("title") String title);

    /** The destination distinguishes an admin task from a learner receipt for the same account and record. */
    @Query("select n.id from Notification n where n.targetType = :targetType and n.targetId = :targetId"
            + " and n.targetPath = :targetPath and (n.notificationStatus = UNREAD or n.readUndoable) order by n.id")
    List<Long> findTaskIds(@Param("targetType") String targetType, @Param("targetId") Long targetId,
            @Param("targetPath") String targetPath);

    @Query("select n.id from Notification n where n.user.id in :userIds and n.notificationType = :type"
            + " and (n.notificationStatus = UNREAD or n.readUndoable) order by n.id")
    List<Long> findReplaceableReminderIds(@Param("userIds") Collection<Long> userIds, @Param("type") NotificationType type);

    /** The caller has locked these ids, including rows that were read while waiting for the locks. */
    @Modifying(flushAutomatically = true)
    @Query("delete from Notification n where n.id in :ids and n.notificationStatus = UNREAD")
    void deleteLockedUnread(@Param("ids") Collection<Long> ids);

    @Modifying(flushAutomatically = true)
    @Query("update Notification n set n.readUndoable = false where n.id in :ids and n.readUndoable")
    void retireLockedReads(@Param("ids") Collection<Long> ids);

    /** The last of these notices about a record. */
    Optional<Notification> findFirstByUserIdAndTargetTypeAndTargetIdAndTitleInOrderByIdDesc(
            Long userId, String targetType, Long targetId, Collection<String> titles);

    /** The persistence context is not cleared: whoever withdraws a notice goes on with the record it was about. */
    @Modifying(flushAutomatically = true)
    @Query("delete from Notification n where n.id in :ids")
    void deleteByIdIn(@Param("ids") Collection<Long> ids);
}
