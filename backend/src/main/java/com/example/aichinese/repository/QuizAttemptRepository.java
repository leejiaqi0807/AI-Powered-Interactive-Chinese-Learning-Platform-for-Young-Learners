package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.QuizAttempt;

public interface QuizAttemptRepository extends JpaRepository<QuizAttempt, Long> {

    @EntityGraph(attributePaths = "quiz.lesson")
    Optional<QuizAttempt> findByIdAndStudentId(Long id, Long studentId);

    boolean existsByQuizIdAndSubmittedTrue(Long quizId);

    @Query("""
            select distinct a.quiz.id from QuizAttempt a
            where a.quiz.id in :quizIds and a.submitted = true
            """)
    Set<Long> findSubmittedQuizIds(@Param("quizIds") Collection<Long> quizIds);

    /** One row even for an unstarted quiz. Earlier attempts follow later ones, so ties retain the newest. */
    record QuizRow(Long lessonId, Long quizId, Long attemptId, Boolean submitted, Long score, Long maxScore) {
    }

    @Query("""
            select q.lesson.id, q.id, a.id, a.submitted, a.score, a.maxScore
            from Quiz q left join QuizAttempt a on a.quiz = q and a.student.id = :studentId
            where q.lesson.id in :lessonIds and q.contentStatus = PUBLISHED
            order by q.createdAt, q.id, a.completedAt desc, a.id desc
            """)
    List<QuizRow> findLessonQuizzes(@Param("studentId") Long studentId, @Param("lessonIds") Collection<Long> lessonIds);

    /** The most recent open attempt of the student on the quiz. */
    Optional<QuizAttempt> findFirstByStudentIdAndQuizIdAndSubmittedFalseOrderByIdDesc(Long studentId, Long quizId);
}
