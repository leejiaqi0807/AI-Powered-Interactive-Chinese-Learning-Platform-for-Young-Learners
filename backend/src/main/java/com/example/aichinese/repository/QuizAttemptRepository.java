package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.QuizAttempt;

public interface QuizAttemptRepository extends JpaRepository<QuizAttempt, Long> {

    @EntityGraph(attributePaths = "quiz.lesson")
    Optional<QuizAttempt> findByIdAndStudentId(Long id, Long studentId);

    boolean existsByQuizIdAndSubmittedTrue(Long quizId);

    /** Publishing holds the class lock. Even an empty attempt must reload its questions before the next edit. */
    @Modifying(flushAutomatically = true)
    @Query(value = """
            update quiz_attempts set updated_at = greatest(updated_at + interval 1 microsecond, :now)
            where quiz_id = :quizId and submitted = false
            """, nativeQuery = true)
    void advanceOpenVersions(@Param("quizId") Long quizId, @Param("now") LocalDateTime now);

    @Query("""
            select distinct a.quiz.id from QuizAttempt a
            where a.quiz.id in :quizIds and a.submitted = true
            """)
    Set<Long> findSubmittedQuizIds(@Param("quizIds") Collection<Long> quizIds);

    /** A completed quiz can also have an open retake. Both checks use the student, quiz, submitted index. */
    record QuizState(Long lessonId, Long quizId, boolean submitted, boolean open, boolean passed) {
    }

    @Query("""
            select q.lesson.id, q.id,
                   exists (select 1 from QuizAttempt a where a.student.id = :studentId and a.quiz = q and a.submitted = true),
                   exists (select 1 from QuizAttempt a where a.student.id = :studentId and a.quiz = q and a.submitted = false),
                   exists (select 1 from QuizAttempt a where a.student.id = :studentId and a.quiz = q and a.submitted = true
                           and a.maxScore > 0 and a.score * 100.0 >= a.maxScore * 80.0)
            from Quiz q
            where q.lesson.id in :lessonIds and q.contentStatus = PUBLISHED
            """)
    List<QuizState> findLessonQuizzes(@Param("studentId") Long studentId, @Param("lessonIds") Collection<Long> lessonIds);

    record SubmittedScore(Long attemptId, long score, long maxScore, LocalDateTime submittedAt) {
    }

    interface BestScore {
        int getSubmittedCount();
        Long getAttemptId();
        int getPercentScore();
    }

    /** Keep the result bounded even for frequent retakes. DIV matches QuizScoring.percentage for nonnegative points. */
    @Query(value = """
            select count(*) over () as submittedCount, a.id as attemptId,
                   case when a.max_score > 0 then (cast(a.score as decimal(20,0)) * 100) div a.max_score
                        else 0 end as percentScore
            from quiz_attempts a
            where a.student_id = :studentId and a.quiz_id = :quizId and a.submitted = true
            order by percentScore desc, a.completed_at desc, a.id desc
            limit 1
            """, nativeQuery = true)
    Optional<BestScore> bestSubmittedScore(@Param("studentId") Long studentId, @Param("quizId") Long quizId);

    /** History is newest first, regardless of score. */
    @Query("""
            select a.id, a.score, a.maxScore, a.completedAt from QuizAttempt a
            where a.student.id = :studentId and a.quiz.id = :quizId and a.submitted = true
            order by a.completedAt desc, a.id desc
            """)
    Page<SubmittedScore> findSubmittedScores(@Param("studentId") Long studentId, @Param("quizId") Long quizId,
            Pageable pageable);

    /** The most recent open attempt of the student on the quiz. */
    Optional<QuizAttempt> findFirstByStudentIdAndQuizIdAndSubmittedFalseOrderByIdDesc(Long studentId, Long quizId);
}
