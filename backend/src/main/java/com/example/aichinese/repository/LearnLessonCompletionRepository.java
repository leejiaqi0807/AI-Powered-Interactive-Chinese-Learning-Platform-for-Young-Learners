package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import jakarta.persistence.LockModeType;

import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnLessonCompletion;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.repository.projection.IdCountProjection;

public interface LearnLessonCompletionRepository extends JpaRepository<LearnLessonCompletion, Long> {

    /** The least recently studied eligible lesson, if the student still has review XP available today. */
    @Query("""
            select l from LearnLessonCompletion c join c.lesson l
            where c.student.id = :studentId and c.firstCompletedAt < :dayStart
              and l.lessonKind in :kinds and l.unit.publishStatus = PUBLISHED
              and exists (select q.id from LearnQuestion q where q.lesson = l)
              and (select count(p) from PointsTransaction p
                  where p.student.id = :studentId and p.sourceType = :source) < :dailyLimit
              and not exists (select p.id from PointsTransaction p
                  where p.student = c.student and p.sourceType = :source and p.sourceId = l.id)
            order by c.lastCompletedAt, l.id limit 1
            """)
    Optional<LearnLesson> nextReview(Long studentId, LocalDateTime dayStart, Collection<LearnLessonKind> kinds,
            String source, int dailyLimit);

    /** The student's stops of the given kinds first finished since {@code since}, the latest first. */
    @Query("""
            select c from LearnLessonCompletion c join fetch c.lesson lesson
            where c.student.id = :studentId and c.firstCompletedAt >= :since and lesson.lessonKind in :kinds
            order by c.firstCompletedAt desc, lesson.id asc
            """)
    List<LearnLessonCompletion> findRecentCompletions(
            @Param("studentId") Long studentId,
            @Param("since") LocalDateTime since,
            @Param("kinds") Collection<LearnLessonKind> kinds,
            Pageable page);

    /** Locks this row alone: a derived query would join the lesson, which all learners share, and lock it as well. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select c from LearnLessonCompletion c where c.student.id = :studentId and c.lesson.id = :lessonId")
    Optional<LearnLessonCompletion> findLockedByStudentIdAndLessonId(
            @Param("studentId") Long studentId,
            @Param("lessonId") Long lessonId);

    long countByStudentId(Long studentId);

    /** Finished stops of the given kinds (the lessons and reviews, for the lesson badges). */
    @Query("select count(c) from LearnLessonCompletion c where c.student.id = :studentId and c.lesson.lessonKind in :kinds")
    long countByStudentIdAndLessonKinds(
            @Param("studentId") Long studentId,
            @Param("kinds") Collection<LearnLessonKind> kinds);

    /**
     * Active learner user ids whose way on now leads through a unit they have still to finish,
     * and who have no notice about it yet ("New in Learn"): those who finished a stop after it, and those who had finished
     * everything the path had without it. A checkpoint comes after the unit that stores it and does not count
     * towards that unit's completion. Units below the learner's start level are optional review.
     */
    String LEARNERS_PAST_UNIT = """
            select s.user.id from StudentProfile s
            join LearnUnit added on added.id = :unitId and added.publishStatus = PUBLISHED
            left join LearningPlan plan on plan.student = s and plan.active = true
            where s.user.active = true and s.user.deletedAt is null
              and coalesce(plan.pathStartLevel, 1) <= added.pathLevel
              and not exists (select 1 from Notification n
                  where n.user = s.user and n.targetType = :targetType and n.targetId = added.id)
              and exists (select 1 from LearnLesson open where open.unit = added and open.lessonKind in :kinds
                  and not exists (select 1 from LearnLessonCompletion own where own.student = s and own.lesson = open))
              and (exists (select 1 from LearnLessonCompletion later where later.student = s
                      and (later.lesson.unit.position > added.position
                          or (later.lesson.unit = added and later.lesson.lessonKind = CHECKPOINT)))
                  or (exists (select 1 from LearnLessonCompletion begun where begun.student = s)
                      and not exists (select 1 from LearnLesson rest
                          where rest.lessonKind <> BONUS and rest.unit.pathLevel >= coalesce(plan.pathStartLevel, 1)
                            and ((rest.unit.publishStatus = PUBLISHED and rest.unit <> added)
                                or (rest.lessonKind = CHECKPOINT and exists (select 1 from LearnUnit sibling
                                    where sibling.pathLevel = rest.unit.pathLevel and sibling.publishStatus = PUBLISHED
                                      and sibling <> added)))
                            and not exists (select 1 from LearnLessonCompletion done
                                where done.student = s and done.lesson = rest))))
            """;

    @Query(LEARNERS_PAST_UNIT + "and s.user.id > :afterUserId order by s.user.id")
    List<Long> findLearnerIdsPastUnitAfter(Long unitId, Collection<LearnLessonKind> kinds, String targetType,
            Long afterUserId, Pageable pageable);

    /** A learner may have finished the unit or changed their plan since the page was selected. */
    @Query(LEARNERS_PAST_UNIT + "and s.user.id in :userIds")
    Set<Long> findLearnersStillPastUnit(Long unitId, Collection<LearnLessonKind> kinds, String targetType, Set<Long> userIds);

    /** Per unit, the students who finished at least one of its stops ("N students started"). */
    @Query("""
            select l.unit.id as id, count(distinct c.student.id) as total
            from LearnLessonCompletion c join c.lesson l where c.student.user.deletedAt is null
            group by l.unit.id
            """)
    List<IdCountProjection> countStudentsPerUnit();

    @Query("select count(distinct c.student.id) from LearnLessonCompletion c "
            + "where c.lesson.unit.id = :unitId and c.student.user.deletedAt is null")
    long countStudentsInUnit(@Param("unitId") Long unitId);
}
