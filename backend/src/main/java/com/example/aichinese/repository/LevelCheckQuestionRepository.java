package com.example.aichinese.repository;

import java.util.List;
import java.util.Optional;
import java.util.Set;

import jakarta.persistence.LockModeType;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.LevelCheckQuestion;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.PublishStatus;

public interface LevelCheckQuestionRepository extends JpaRepository<LevelCheckQuestion, Long> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<LevelCheckQuestion> findLockedById(Long id);

    boolean existsByMandarinLevel(LevelCheckLevel level);

    boolean existsByPublishStatus(PublishStatus publishStatus);

    /**
     * Exclude submitted ids before picking the least answered question per skill and tier (the oldest on a tie), so
     * every published question gets its turn and a retake meets new ones. A graded question moved to another skill
     * must not hide an unused candidate. On the first step Hibernate binds the empty set as (null), so IS NOT TRUE
     * keeps every candidate. Only the pending answer needs its original row.
     */
    @Query(value = """
            select q.* from level_check_questions q
            join (
                select id from (
                    select id, row_number() over (partition by mandarin_level, difficulty, skill
                                                  order by answered_count, id) as turn
                    from level_check_questions
                    where publish_status = 'PUBLISHED' and (id in (:answeredIds)) is not true
                ) queued where turn = 1
                union all
                select id from level_check_questions where id = :issuedId
            ) picked on picked.id = q.id
            """, nativeQuery = true)
    List<LevelCheckQuestion> findCandidatesAndIssued(
            @Param("answeredIds") Set<Long> answeredIds, @Param("issuedId") Long issuedId);

    String ADMIN_QUESTION_FILTERS = """
            from LevelCheckQuestion q
            where (:status is null or q.publishStatus = :status)
              and (:keyword is null or locate(:keyword, lower(q.prompt)) > 0
                   or locate(:keyword, lower(q.hanzi)) > 0
                   or locate(:keyword, lower(q.audioText)) > 0)
            """;

    /** Admin list: Beginner 1 before Beginner 2, easy then medium then hard (not alphabetical), then oldest first. */
    @Query(value = "select q " + ADMIN_QUESTION_FILTERS + """
            order by q.mandarinLevel asc,
                     case when q.difficulty = com.example.aichinese.entity.enums.LevelCheckDifficulty.EASY then 0
                          when q.difficulty = com.example.aichinese.entity.enums.LevelCheckDifficulty.MEDIUM then 1
                          else 2 end,
                     q.id asc
            """,
            countQuery = "select count(q) " + ADMIN_QUESTION_FILTERS)
    Page<LevelCheckQuestion> findAdminQuestions(
            @Param("keyword") String keyword, @Param("status") PublishStatus status, Pageable pageable);

    /** Counts one answer in one statement, so students answering the same question at once are all counted. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("update LevelCheckQuestion q set q.answeredCount = q.answeredCount + 1, "
            + "q.correctCount = q.correctCount + :correct where q.id = :id")
    void countAnswer(@Param("id") Long id, @Param("correct") int correct);
}
