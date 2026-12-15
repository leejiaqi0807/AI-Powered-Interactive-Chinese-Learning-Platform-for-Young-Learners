package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.Quiz;

public interface QuizRepository extends JpaRepository<Quiz, Long> {

    boolean existsByLessonId(Long lessonId);

    @Query("select exists (select 1 from Quiz q where q.lesson.id = :lessonId and q.contentStatus = PUBLISHED and q.hintsAllowed)")
    boolean hintsAllowed(@Param("lessonId") Long lessonId);

    Optional<Quiz> findByLessonId(Long lessonId);

    List<Quiz> findByLessonIdIn(Collection<Long> lessonIds);
}
