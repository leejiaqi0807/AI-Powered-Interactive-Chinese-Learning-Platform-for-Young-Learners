package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.ClassActivityCompletion;
import com.example.aichinese.entity.enums.ClassActivityType;

public interface ClassActivityCompletionRepository extends JpaRepository<ClassActivityCompletion, Long> {

    Optional<ClassActivityCompletion> findByStudentIdAndActivityTypeAndActivityId(
            Long studentId,
            ClassActivityType activityType,
            Long activityId);

    record ActivityRow(Long lessonId, String type, Long id, String title, Long completionId) {
    }

    /** Activity ids are local to their type. The join also checks the lesson so stale completions never transfer. */
    @Query(value = """
            select a.lesson_id, a.activity_type, a.id, a.title, c.id as completion_id
            from (
                select lesson_id, 'FLASHCARDS' as activity_type, id, title from flashcards
                where lesson_id in (:lessonIds) and content_status = 'PUBLISHED'
                union all
                select lesson_id, 'TRACING', id, title from tracing_exercises
                where lesson_id in (:lessonIds) and content_status = 'PUBLISHED'
                union all
                select lesson_id, 'MATCHING', id, title from matching_games
                where lesson_id in (:lessonIds) and content_status = 'PUBLISHED'
            ) a
            left join class_activity_completions c on c.student_id = :studentId and c.lesson_id = a.lesson_id
                and c.activity_type = a.activity_type and c.activity_id = a.id
            order by field(a.activity_type, 'FLASHCARDS', 'TRACING', 'MATCHING'), a.id
            """, nativeQuery = true)
    List<ActivityRow> findLiveActivities(@Param("studentId") Long studentId, @Param("lessonIds") Collection<Long> lessonIds);
}
