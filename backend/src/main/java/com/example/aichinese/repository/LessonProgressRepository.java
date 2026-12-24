package com.example.aichinese.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.LessonProgress;

public interface LessonProgressRepository extends JpaRepository<LessonProgress, Long> {

    Optional<LessonProgress> findByStudentIdAndLessonId(Long studentId, Long lessonId);

    boolean existsByStudentId(Long studentId);

    /**
     * The lessons a learner can read now: published, in a class they are in (published, or archived: joined learners
     * keep read access), whether or not they have worked in them yet.
     */
    String READABLE_LESSON = """
            select l from Lesson l
            join ClassEnrolment e on e.coursePackage = l.module.coursePackage and e.student.user.id = :userId
            left join LessonProgress p on p.lesson = l and p.student = e.student
            where l.contentStatus = com.example.aichinese.entity.enums.ContentStatus.PUBLISHED
              and l.revisionOf is null
              and l.module.coursePackage.contentStatus in (PUBLISHED, ARCHIVED)
            """;

    /** The lesson worked in last comes first, then the lessons of the class joined last, in class order. */
    @Query(READABLE_LESSON
            + " order by p.updatedAt desc nulls last, e.joinedAt desc, e.id desc, l.module.sortOrder, l.unitPosition, l.id")
    List<Lesson> findReadableLessons(@Param("userId") Long userId, Pageable pageable);

    @Query(READABLE_LESSON + " and l.id = :lessonId")
    Optional<Lesson> findReadableLesson(@Param("userId") Long userId, @Param("lessonId") Long lessonId);
}
