package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.dto.auth.CurrentUserResponse;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.User;

import jakarta.persistence.LockModeType;

public interface StudentProfileRepository extends JpaRepository<StudentProfile, Long> {

    Optional<StudentProfile> findByUserId(Long userId);

    Optional<CurrentUserResponse.StudentProfileSummary> findSummaryByUser(User user);

    /** A demo persona's profile (addresses are stored in lower case). */
    Optional<StudentProfile> findByUserEmail(String email);

    /** A bounded page of recently active learners. Calculate each remaining goal only after locking the page. */
    @Query("""
            select s.user.id from StudentProfile s
            where s.user.id > :afterUserId and s.user.active = true and s.user.deletedAt is null
              and exists (select 1 from LearningPlan p where p.student = s and p.active = true)
              and exists (select 1 from PointsTransaction t where t.student = s
                          and t.createdAt >= :activeSince and t.createdAt < :dayEnd)
            order by s.user.id
            """)
    List<Long> findDailyGoalCandidates(@Param("activeSince") LocalDateTime activeSince,
            @Param("dayEnd") LocalDateTime dayEnd, @Param("afterUserId") Long afterUserId, Pageable pageable);

    /**
     * Load the profile row, not just the covering user_id index. XP, goal changes and reviews take
     * an exclusive lock on the primary record, which a shared secondary-index lock would not block.
     */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select s from StudentProfile s where s.user.id in :userIds order by s.user.id")
    List<StudentProfile> lockForNotifications(@Param("userIds") Collection<Long> userIds);

    record DailyGoal(Long userId, long remainingXp) {
    }

    /** Only learners with a plan and XP left today. A learner active earlier this week may have no points today. */
    @Query("""
            select new com.example.aichinese.repository.StudentProfileRepository$DailyGoal(
                s.user.id, s.dailyGoalXp - coalesce(sum(t.pointsDelta), 0L))
            from StudentProfile s
            left join PointsTransaction t on t.student = s and t.createdAt >= :dayStart and t.createdAt < :dayEnd
            where s.user.id in :userIds
              and exists (select 1 from LearningPlan p where p.student = s and p.active = true)
            group by s.user.id, s.dailyGoalXp
            having s.dailyGoalXp > coalesce(sum(t.pointsDelta), 0L)
            """)
    List<DailyGoal> findDailyGoalsForReminder(@Param("userIds") Collection<Long> userIds,
            @Param("dayStart") LocalDateTime dayStart, @Param("dayEnd") LocalDateTime dayEnd);
}
