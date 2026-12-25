package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.PracticeAnswer;
import com.example.aichinese.entity.enums.PracticeType;

public interface PracticeAnswerRepository extends JpaRepository<PracticeAnswer, Long> {

    interface InsightCounts {
        PracticeType getPracticeType();

        long getSureAndRight();

        long getLuckyGuesses();

        long getSureButWrong();

        long getWrongGuesses();

        long getCarriedHints();
    }

    /**
     * Hints served in the window are already counted, answered or not. A hinted answer adds one
     * only if its hint came earlier. A later hint for the same item belongs to a separate retry.
     */
    @Query("""
            select a.practiceType as practiceType,
                   count(a.id) filter (where a.correct and a.confidence = SURE) as sureAndRight,
                   count(a.id) filter (where a.correct and a.confidence = GUESS) as luckyGuesses,
                   count(a.id) filter (where not a.correct and a.confidence = SURE) as sureButWrong,
                   count(a.id) filter (where not a.correct and a.confidence = GUESS) as wrongGuesses,
                   count(a.id) filter (where a.hintUsed and not exists (
                       select h.id from ServedHint h
                       where h.student.id = :studentId and h.itemRef = concat('PRACTICE#', a.itemRef)
                         and h.createdAt between :from and a.createdAt
                   )) as carriedHints
            from PracticeAnswer a
            where a.student.id = :studentId and a.createdAt >= :from
            group by a.practiceType
            """)
    List<InsightCounts> countInsightsSince(@Param("studentId") Long studentId, @Param("from") LocalDateTime from);

    interface ItemTime {
        String getItemRef();

        LocalDateTime getLatest();
    }

    /** Answer and hint references have distinct prefixes. Read the last event of each kind once per submission. */
    @Query("""
            select a.itemRef as itemRef, max(a.createdAt) as latest
            from PracticeAnswer a where a.student.id = :student and a.itemRef in :items group by a.itemRef
            union all
            select h.itemRef as itemRef, max(h.createdAt) as latest
            from ServedHint h where h.student.id = :student and h.itemRef in :hints group by h.itemRef
            """)
    List<ItemTime> latestEvents(@Param("student") Long studentId, @Param("items") Collection<String> items,
            @Param("hints") Collection<String> hints);

    /** When the student last had an answer to the item ({@code LISTENING#3#2}) checked; null if never. */
    @Query("select max(a.createdAt) from PracticeAnswer a where a.student.id = :studentId and a.itemRef = :itemRef")
    LocalDateTime findLastAnsweredAt(@Param("studentId") Long studentId, @Param("itemRef") String itemRef);
}
