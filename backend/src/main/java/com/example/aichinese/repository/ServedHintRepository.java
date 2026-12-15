package com.example.aichinese.repository;

import java.time.LocalDateTime;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.ServedHint;

public interface ServedHintRepository extends JpaRepository<ServedHint, Long> {

    /** Count each item once for the limit, even when a retry needed another hint after an answer. */
    record RunUsage(long items, LocalDateTime lastHintForItem) {
    }

    @Query("""
            select new com.example.aichinese.repository.ServedHintRepository$RunUsage(
                count(distinct h.itemRef), max(case when h.itemRef = :itemRef then h.createdAt end))
            from ServedHint h
            where h.student.id = :studentId and h.runId = :runId and h.itemRef like :setRefPrefix escape '!'
            """)
    RunUsage usageForRun(@Param("studentId") Long studentId, @Param("runId") String runId,
            @Param("setRefPrefix") String setRefPrefix, @Param("itemRef") String itemRef);

    /** Latest timestamp of a hint served for the item after {@code after} (null when none; covered by idx_served_hints_student_item). */
    @Query("""
            select max(h.createdAt) from ServedHint h
            where h.student.id = :studentId and h.itemRef = :itemRef and h.createdAt > :after
            """)
    LocalDateTime findLatestCreatedAtAfter(@Param("studentId") Long studentId, @Param("itemRef") String itemRef,
            @Param("after") LocalDateTime after);

    /** Hints served in Tracing sets since {@code from} (Tracing has no /check endpoint so it writes no PracticeAnswer rows). */
    @Query("""
            select count(h) from ServedHint h
            where h.student.id = :studentId and h.itemRef like 'PRACTICE#TRACING#%' and h.createdAt >= :from
            """)
    long countTracingHintsSince(@Param("studentId") Long studentId, @Param("from") LocalDateTime from);
}
