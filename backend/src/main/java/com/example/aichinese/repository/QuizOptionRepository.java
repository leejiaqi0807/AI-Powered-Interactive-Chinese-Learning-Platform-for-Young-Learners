package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;

public interface QuizOptionRepository extends JpaRepository<QuizOption, Long> {

    /** Options of several questions in one query, in display order. */
    @Query("""
            select o from QuizOption o where o.question.id in :questionIds
            order by o.sortOrder, o.id
            """)
    List<QuizOption> findInDisplayOrder(@Param("questionIds") Collection<Long> questionIds);

    /** Options of the given questions in one query, grouped by question id in display order; no query for no questions. */
    default Map<Long, List<QuizOption>> findForQuestions(Collection<QuizQuestion> questions) {
        List<Long> questionIds = questions.stream().map(QuizQuestion::getId).distinct().toList();
        if (questionIds.isEmpty()) {
            return Map.of();
        }
        return findInDisplayOrder(questionIds).stream()
                .collect(Collectors.groupingBy(
                        option -> option.getQuestion().getId(),
                        LinkedHashMap::new,
                        Collectors.toList()));
    }

    @Modifying
    @Query(value = """
            insert into quiz_options (question_id, option_text, correct_option, feedback, sort_order, created_at, updated_at)
            select :target, option_text, correct_option, feedback, sort_order, :now, :now
            from quiz_options where question_id = :source order by sort_order, id
            """, nativeQuery = true)
    void copyTo(@Param("source") Long source, @Param("target") Long target, @Param("now") LocalDateTime now);

    void deleteByQuestionIdIn(Collection<Long> questionIds);
}
