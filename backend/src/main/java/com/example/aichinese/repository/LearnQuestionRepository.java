package com.example.aichinese.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import com.example.aichinese.dto.plan.HomeResponse;
import com.example.aichinese.entity.LearnQuestion;
import com.example.aichinese.repository.projection.IdCountProjection;

public interface LearnQuestionRepository extends JpaRepository<LearnQuestion, Long> {

    @EntityGraph(attributePaths = "sourceUnit")
    List<LearnQuestion> findByLessonIdOrderByPositionAscIdAsc(Long lessonId);

    List<HomeResponse.Phrase> findPhrasesByLessonIdOrderByPositionAscIdAsc(Long lessonId);

    /** Count, present and grade the same questions, including only checkpoint topics still on the path. */
    String PLAYABLE_QUESTIONS = """
            from LearnQuestion q left join q.sourceUnit source
            where (source is null or source.publishStatus = PUBLISHED)
            """;

    @Query("select q " + PLAYABLE_QUESTIONS + "and q.lesson.id = :lessonId order by q.position, q.id")
    List<LearnQuestion> findPlayableByLessonId(Long lessonId);

    @Query("select q " + PLAYABLE_QUESTIONS + "and q.lesson.id = :lessonId and q.id = :questionId")
    Optional<LearnQuestion> findPlayableQuestion(Long lessonId, Long questionId);

    @Query("select q.lesson.id as id, count(q) as total " + PLAYABLE_QUESTIONS + """
            and q.lesson.lessonKind = CHECKPOINT
            group by q.lesson.id
            """)
    List<IdCountProjection> countPerCheckpoint();

    /** A preview includes the draft being previewed, as if it had already been published. */
    @Query("""
            select count(q) from LearnQuestion q left join q.sourceUnit source
            where q.lesson.id = :lessonId
              and (source is null or source.id = :unitId or source.publishStatus = PUBLISHED)
            """)
    int countForCheckpointPreview(Long lessonId, Long unitId);
}
