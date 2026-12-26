package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.lang.NonNull;

import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.Lesson;

public interface LessonRepository extends JpaRepository<Lesson, Long> {

    @Override
    @EntityGraph(attributePaths = "module")
    @NonNull
    Optional<Lesson> findById(@NonNull Long id);

    record StudentLesson(CoursePackage coursePackage, Lesson lesson, boolean joined) {
    }

    /** Read the lesson, its class and the learner's membership from the same snapshot. */
    @Query("""
            select p, l, exists (select 1 from ClassEnrolment e where e.coursePackage = p and e.student.id = :studentId)
            from Lesson l join l.module.coursePackage p
            where l.id = :lessonId and l.revisionOf is null and p.contentStatus in (PUBLISHED, ARCHIVED)
            """)
    Optional<StudentLesson> findStudentLesson(@Param("studentId") Long studentId, @Param("lessonId") Long lessonId);

    record AnnouncementTitles(String classTitle, String lessonTitle) {
    }

    /** Serialize competing broadcasts for this lesson before checking for newer notices. Working copies stay private. */
    @Query(value = """
            select c.title as classTitle, l.title as lessonTitle
            from lessons l join learning_modules m on m.id = l.module_id
            join course_packages c on c.id = m.course_package_id
            where c.id = :classId and l.id = :lessonId
              and l.content_status = 'PUBLISHED' and l.revision_of_lesson_id is null
            for update of l
            """, nativeQuery = true)
    Optional<AnnouncementTitles> lockForAnnouncement(@Param("classId") Long classId, @Param("lessonId") Long lessonId);

    /** The lessons of the given units (no working copies), in unit order. */
    List<Lesson> findByModuleIdInAndRevisionOfIsNullOrderByUnitPositionAscIdAsc(Collection<Long> moduleIds);

    @Query("""
            select count(l) from Lesson l
            where l.module.coursePackage.id = :classId and l.contentStatus = PUBLISHED and l.revisionOf is null
            """)
    long countPublishedInClass(@Param("classId") Long classId);

    @Query("select coalesce(max(l.unitPosition), 0) from Lesson l where l.module.id = :unitId and l.revisionOf is null")
    int lastPositionInUnit(@Param("unitId") Long unitId);

    /**
     * Puts a lesson, with its working copy, at another place of its unit. The bulk update leaves the lesson's version
     * alone: its content did not change, so an editor open on it can still save.
     */
    @Modifying(flushAutomatically = true)
    @Query("update Lesson l set l.unitPosition = :position where l.id = :lessonId or l.revisionOf.id = :lessonId")
    void placeInUnit(@Param("lessonId") Long lessonId, @Param("position") int position);

    Optional<Lesson> findByRevisionOfId(Long lessonId);

    /** Demo histories refer to the original lesson in a named class. Lesson titles can repeat across classes. */
    @Query("""
            select lesson from Lesson lesson
            where lesson.module.coursePackage.title = :classTitle and lesson.title = :lessonTitle and lesson.revisionOf is null
            order by lesson.id limit 1
            """)
    Optional<Lesson> findByClassAndLessonTitle(@Param("classTitle") String classTitle, @Param("lessonTitle") String lessonTitle);

    /** The working copies of these lessons, each with its published lesson. */
    @Query("select copy from Lesson copy join fetch copy.revisionOf lesson where lesson.id in :lessonIds")
    List<Lesson> findByRevisionOfIdIn(@Param("lessonIds") Collection<Long> lessonIds);

    /** Scalar class id of a non-revision lesson, avoiding loading managed entities before taking the class lock. */
    @Query("""
            select lesson.module.coursePackage.id from Lesson lesson
            where lesson.id = :lessonId and lesson.revisionOf is null
            """)
    Optional<Long> findClassIdOfLesson(@Param("lessonId") Long lessonId);
}
