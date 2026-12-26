package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.List;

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

    /** When the student last opened a hint for the item ({@code PRACTICE#LISTENING#3#2}); null if never. */
    @Query("select max(h.createdAt) from ServedHint h where h.student.id = :studentId and h.itemRef = :itemRef")
    LocalDateTime findLastServedAt(@Param("studentId") Long studentId, @Param("itemRef") String itemRef);

    interface HintCount {
        String getActivity();
        long getTotal();
    }

    /** Group PRACTICE#TYPE#set#item by TYPE. Lessons and Revision share the null bucket. */
    @Query(value = """
            select case when item_ref like 'PRACTICE#%'
                        then substring_index(substring_index(item_ref, '#', 2), '#', -1)
                   end as activity, count(*) as total
            from served_hints
            where student_id = :studentId and created_at >= :from
            group by activity
            """, nativeQuery = true)
    List<HintCount> countByActivitySince(@Param("studentId") Long studentId, @Param("from") LocalDateTime from);
}
