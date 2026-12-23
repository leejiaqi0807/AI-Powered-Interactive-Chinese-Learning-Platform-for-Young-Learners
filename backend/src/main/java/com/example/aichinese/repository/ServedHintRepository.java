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

    /** Every hint the learner opened since {@code from}, in lessons, Practice and Revision. */
    @Query("select count(h) from ServedHint h where h.student.id = :studentId and h.createdAt >= :from")
    long countSince(@Param("studentId") Long studentId, @Param("from") LocalDateTime from);

    /** The hints among them that a lesson or Revision served. */
    @Query("""
            select count(h) from ServedHint h
            where h.student.id = :studentId and h.itemRef not like 'PRACTICE#%' and h.createdAt >= :from
            """)
    long countOutsidePracticeSince(@Param("studentId") Long studentId, @Param("from") LocalDateTime from);

    /** Hints served in Tracing sets since {@code from} (Tracing has no /check endpoint so it writes no PracticeAnswer rows). */
    @Query("""
            select count(h) from ServedHint h
            where h.student.id = :studentId and h.itemRef like 'PRACTICE#TRACING#%' and h.createdAt >= :from
            """)
    long countTracingHintsSince(@Param("studentId") Long studentId, @Param("from") LocalDateTime from);
}
