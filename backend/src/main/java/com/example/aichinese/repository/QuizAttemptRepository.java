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

    /** A completed quiz can also have an open retake. Both checks use the student, quiz, submitted index. */
    record QuizState(Long lessonId, Long quizId, boolean submitted, boolean open) {
    }

    @Query("""
            select q.lesson.id, q.id,
                   exists (select 1 from QuizAttempt a where a.student.id = :studentId and a.quiz = q and a.submitted = true),
                   exists (select 1 from QuizAttempt a where a.student.id = :studentId and a.quiz = q and a.submitted = false)
            from Quiz q
            where q.lesson.id in :lessonIds and q.contentStatus = PUBLISHED
            """)
    List<QuizState> findLessonQuizzes(@Param("studentId") Long studentId, @Param("lessonIds") Collection<Long> lessonIds);

    record SubmittedScore(Long attemptId, long score, long maxScore) {
    }

    /** Only details and results need scores. The newest attempt wins a tie by percentage. */
    @Query("""
            select a.id, a.score, a.maxScore from QuizAttempt a
            where a.student.id = :studentId and a.quiz.id = :quizId and a.submitted = true
            order by a.completedAt desc, a.id desc
            """)
    List<SubmittedScore> findSubmittedScores(@Param("studentId") Long studentId, @Param("quizId") Long quizId);

    /** The most recent open attempt of the student on the quiz. */
    Optional<QuizAttempt> findFirstByStudentIdAndQuizIdAndSubmittedFalseOrderByIdDesc(Long studentId, Long quizId);
}
