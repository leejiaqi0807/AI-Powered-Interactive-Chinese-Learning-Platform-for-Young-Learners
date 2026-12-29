package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.dto.plan.HomeResponse;
import com.example.aichinese.entity.ClassEnrolment;
import com.example.aichinese.entity.CoursePackage;

public interface ClassEnrolmentRepository extends JpaRepository<ClassEnrolment, Long> {

    /** My classes includes published classes and the archives their learners can still open. */
    String VISIBLE_TO_MEMBER = """
            where e.student.id = :studentId and p.contentStatus in (PUBLISHED, ARCHIVED)
            """;
    String VISIBLE_CLASSES = """
            select p from ClassEnrolment e join e.coursePackage p left join fetch p.category
            """ + VISIBLE_TO_MEMBER;

    Optional<ClassEnrolment> findByStudentIdAndCoursePackageId(Long studentId, Long coursePackageId);

    /** The learners in the class now; those who have left it or deleted their account are not. */
    @Query("select count(e) from ClassEnrolment e where e.coursePackage.id = :classId and e.student.user.deletedAt is null")
    long countLearners(@Param("classId") Long classId);

    @Query(VISIBLE_CLASSES + "order by e.joinedAt desc, e.id desc")
    List<CoursePackage> findVisibleClasses(@Param("studentId") Long studentId);

    @Query(VISIBLE_CLASSES + "and p.id in :classIds")
    List<CoursePackage> findVisibleClasses(@Param("studentId") Long studentId, @Param("classIds") Collection<Long> classIds);

    @Query("select count(e) from ClassEnrolment e join e.coursePackage p " + VISIBLE_TO_MEMBER)
    long countVisibleClasses(@Param("studentId") Long studentId);

    /** For Home, when no class of the plan has a lesson left: the first unfinished one, in the order of My classes. */
    @Query("""
            select c.id, c.title, l.id, l.title
            from ClassEnrolment e join e.coursePackage c
            join LearningModule m on m.coursePackage = c
            join Lesson l on l.module = m
            where e.student.id = :studentId and c.contentStatus = PUBLISHED
              and l.contentStatus = PUBLISHED and l.revisionOf is null
              and not exists (select p.id from LessonProgress p
                  where p.student = e.student and p.lesson = l and p.completed = true)
            order by e.joinedAt desc, e.id desc, m.sortOrder, m.id, l.unitPosition, l.id limit 1
            """)
    Optional<HomeResponse.ClassLesson> nextClassLesson(@Param("studentId") Long studentId);

    /** Bounded ascending slice of active learners who had joined the class by publication. */
    @Query("""
            select e.student.user.id from ClassEnrolment e
            where e.coursePackage.id = :classId
              and e.id <= :lastEnrolmentId
              and e.student.user.active = true
              and e.student.user.deletedAt is null
              and e.student.user.id > :afterUserId
            order by e.student.user.id asc
            """)
    List<Long> findActiveLearnerIdsOfClassAfter(
            @Param("classId") Long classId,
            @Param("lastEnrolmentId") long lastEnrolmentId,
            @Param("afterUserId") Long afterUserId,
            Pageable pageable);

    /**
     * Recheck membership under lock, excluding re-joins and anyone already told of a later edit, even if read.
     * Avoid locking profiles after enrolments: leaving locks them first.
     */
    @Query(value = """
            select s.user_id from class_enrolments e
            join student_profiles s on s.id = e.student_id
            where e.course_package_id = :classId and e.id <= :lastEnrolmentId and s.user_id in :userIds
              and not exists (select 1 from notifications n
                  where n.user_id = s.user_id and n.target_type = 'LESSON' and n.target_id = :lessonId
                    and n.title = :title and n.id > :lastNoticeId)
            for share of e
            """, nativeQuery = true)
    Set<Long> lockLessonRecipients(Long classId, Long lessonId, String title,
            long lastEnrolmentId, long lastNoticeId, Set<Long> userIds);

    /** The same recheck for a restored lesson: only who has finished all the others, and was never told of this one. */
    @Query(value = """
            select s.user_id from class_enrolments e
            join student_profiles s on s.id = e.student_id
            where e.course_package_id = :classId and e.id <= :lastEnrolmentId and s.user_id in :userIds
              and not exists (select 1 from notifications n
                  where n.user_id = s.user_id and n.target_type = 'LESSON' and n.target_id = :lessonId
                    and n.title = :title)
              and not exists (select 1 from learning_modules m
                  join lessons l on l.module_id = m.id
                  left join lesson_progress p on p.lesson_id = l.id and p.student_id = s.id and p.completed
                  where m.course_package_id = :classId and l.content_status = 'PUBLISHED'
                    and l.revision_of_lesson_id is null
                    and ((l.id = :lessonId and p.id is not null) or (l.id <> :lessonId and p.id is null)))
            for share of e
            """, nativeQuery = true)
    Set<Long> lockRestoredLessonRecipients(Long classId, Long lessonId, String title,
            long lastEnrolmentId, Set<Long> userIds);
}
