package com.example.aichinese.repository;

import java.time.LocalDateTime;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.ServedHint;

public interface ServedHintRepository extends JpaRepository<ServedHint, Long> {

    /**
     * Count distinct items in a signed run, keeping the predicate on {@code (student_id, run_id, item_ref)} indexable.
     */
    @Query("""
            select count(distinct h.itemRef) >= :limit and count(case when h.itemRef = :itemRef then 1 end) = 0
            from ServedHint h
            where h.student.id = :studentId and h.itemRef like :setRefPrefix escape '!' and h.runId = :runId
            """)
    boolean allowanceUsedForRun(@Param("studentId") Long studentId, @Param("setRefPrefix") String setRefPrefix,
            @Param("itemRef") String itemRef, @Param("runId") String runId, @Param("limit") int limit);

    boolean existsByStudentIdAndItemRefAndRunId(Long studentId, String itemRef, String runId);

    boolean existsByStudentIdAndItemRefAndRunIdAndCreatedAtAfter(
            Long studentId, String itemRef, String runId, LocalDateTime after);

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
