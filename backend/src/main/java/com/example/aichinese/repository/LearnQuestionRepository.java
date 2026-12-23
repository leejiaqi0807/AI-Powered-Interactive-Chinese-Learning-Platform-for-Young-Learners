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

    Optional<LearnQuestion> findByIdAndLessonId(Long id, Long lessonId);

    /** The student path shows how many questions each level checkpoint asks: none on a unit that is not published. */
    @Query("""
            select q.lesson.id as id, count(q) as total from LearnQuestion q left join q.sourceUnit source
            where q.lesson.lessonKind = com.example.aichinese.entity.enums.LearnLessonKind.CHECKPOINT
              and (source is null or source.publishStatus = com.example.aichinese.entity.enums.PublishStatus.PUBLISHED)
            group by q.lesson.id
            """)
    List<IdCountProjection> countPerCheckpoint();
}
