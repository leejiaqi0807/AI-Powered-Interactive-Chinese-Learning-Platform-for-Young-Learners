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

    /**
     * Opened lessons that are still published and belong to a class the learner currently joined (published, or
     * archived: joined learners keep read access).
     */
    String VISIBLE_OPENED_LESSON_WHERE = """
            where p.student.user.id = :userId
              and l.contentStatus = com.example.aichinese.entity.enums.ContentStatus.PUBLISHED
              and l.revisionOf is null
              and l.module.coursePackage.contentStatus in (PUBLISHED, ARCHIVED)
              and exists (
                  select 1 from ClassEnrolment e
                  where e.coursePackage = l.module.coursePackage and e.student = p.student
              )
            """;

    @Query("select l from LessonProgress p join p.lesson l " + VISIBLE_OPENED_LESSON_WHERE
            + " order by p.updatedAt desc, p.id desc")
    List<Lesson> findOpenedPublishedLessons(@Param("userId") Long userId, Pageable pageable);

    @Query("select l from LessonProgress p join p.lesson l " + VISIBLE_OPENED_LESSON_WHERE
            + " and p.lesson.id = :lessonId")
    Optional<Lesson> findOpenedPublishedLesson(@Param("userId") Long userId, @Param("lessonId") Long lessonId);
}
