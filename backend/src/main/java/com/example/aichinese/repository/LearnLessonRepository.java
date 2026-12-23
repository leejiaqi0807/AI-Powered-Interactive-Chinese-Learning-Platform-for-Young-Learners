package com.example.aichinese.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.enums.LearnLessonKind;

public interface LearnLessonRepository extends JpaRepository<LearnLesson, Long> {

    /**
     * One consistent view of published units (even empty ones) and this student's progress. A level keeps its
     * checkpoint while any of its units is published, also when the unit that stores it is not.
     */
    @Query("""
            select u, l, c.id from LearnUnit u
            left join LearnLesson l on l.unit = u
            left join LearnLessonCompletion c on c.lesson = l and c.student.id = :studentId
            where u.publishStatus = PUBLISHED
              or (l.lessonKind = CHECKPOINT and exists (
                  select sibling.id from LearnUnit sibling
                  where sibling.pathLevel = u.pathLevel and sibling.publishStatus = PUBLISHED))
            order by u.position, l.position
            """)
    List<PathEntry> findStudentPath(Long studentId);

    record PathEntry(LearnUnit unit, LearnLesson lesson, Long completionId) {
    }

    /** Data for planning a new path, independent of the learner's previous placement and unlock state. */
    @Query("""
            select u.id, u.position, u.pathLevel, u.title, u.titleZh, l.title, l.minutes, c.id
            from LearnLesson l join l.unit u
            left join LearnLessonCompletion c on c.lesson = l and c.student.id = :studentId
            where u.publishStatus = PUBLISHED and l.lessonKind in :kinds
            order by u.position, l.position
            """)
    List<PlanLesson> findPlanLessons(Long studentId, List<LearnLessonKind> kinds);

    record PlanLesson(Long unitId, int number, int level, String unitTitle, String unitTitleZh,
            String title, int minutes, Long completionId) {
    }

    /** Same prerequisite rule as LearnPathModel, without loading the whole path for each answer or hint. */
    @Query("""
            select l.title, l.lessonKind, case when done.id is null and exists (
                select earlier.id from LearnLesson earlier join earlier.unit previousUnit
                left join LearnLessonCompletion finished on finished.lesson = earlier and finished.student.id = :studentId
                where earlier.lessonKind <> BONUS and finished.id is null
                  and (previousUnit.publishStatus = PUBLISHED or (earlier.lessonKind = CHECKPOINT and exists (
                      select sibling.id from LearnUnit sibling
                      where sibling.pathLevel = previousUnit.pathLevel and sibling.publishStatus = PUBLISHED)))
                  and (previousUnit.pathLevel = u.pathLevel or previousUnit.pathLevel >= :startLevel)
                  and (previousUnit.position < u.position or (previousUnit = u and earlier.position < l.position))
            ) then true else false end
            from LearnLesson l join l.unit u
            left join LearnLessonCompletion done on done.lesson = l and done.student.id = :studentId
            where l.id = :lessonId
              and (u.publishStatus = PUBLISHED or (l.lessonKind = CHECKPOINT and exists (
                  select sibling.id from LearnUnit sibling
                  where sibling.pathLevel = u.pathLevel and sibling.publishStatus = PUBLISHED)))
            """)
    Optional<LessonAccess> findLessonAccess(Long studentId, Long lessonId, int startLevel);

    record LessonAccess(String title, LearnLessonKind kind, boolean locked) {
    }

    /** The whole path in order (unit, then stop), with each stop's unit. */
    @Query("select l from LearnLesson l join fetch l.unit u order by u.position asc, l.position asc")
    List<LearnLesson> findPathInOrder();

    List<LearnLesson> findByUnitIdOrderByPositionAsc(Long unitId);

    /**
     * The overview only needs counts, not every lesson and its unit loaded as entities: per unit, its stops without a
     * level checkpoint ({@code total}) and how many of those are bonus chests ({@code bonus}).
     */
    @Query("""
            select l.unit.id as id,
                   count(l) as total,
                   count(l.id) filter (where l.lessonKind = BONUS) as bonus
            from LearnLesson l
            where l.lessonKind <> CHECKPOINT
            group by l.unit.id
            """)
    List<UnitLessonCounts> countLessonsPerUnit();

    /** One unit's row of {@link #countLessonsPerUnit()}. */
    interface UnitLessonCounts {

        Long getId();

        long getTotal();

        long getBonus();
    }
}
