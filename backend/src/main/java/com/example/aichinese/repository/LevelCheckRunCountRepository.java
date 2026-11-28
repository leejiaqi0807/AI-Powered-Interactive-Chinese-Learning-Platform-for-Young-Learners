package com.example.aichinese.repository;

import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.LevelCheckRunCount;

public interface LevelCheckRunCountRepository extends Repository<LevelCheckRunCount, String> {

    /** Reserve or refresh this signed run under its row lock. A retry keeps an active run alive. */
    @Modifying
    @Query(value = """
            insert into level_check_run_counts (run_id, counted_through, last_seen_at)
            values (:runId, 0, utc_timestamp(6))
            on duplicate key update last_seen_at = utc_timestamp(6)
            """, nativeQuery = true)
    void touchRunCount(@Param("runId") String runId);

    /** Only the first committed submission of the next step advances the count. */
    @Modifying
    @Query(value = """
            update level_check_run_counts set counted_through = :step
            where run_id = :runId and counted_through < :step
            """, nativeQuery = true)
    int advanceRunCount(@Param("runId") String runId, @Param("step") int step);

    /** Each new run clears a bounded batch of receipts older than any usable token. */
    @Modifying
    @Query(value = """
            delete from level_check_run_counts
            where last_seen_at < timestampadd(second, -:ageSeconds, utc_timestamp(6))
            order by last_seen_at, run_id limit 128
            """, nativeQuery = true)
    void deleteExpiredRunCounts(@Param("ageSeconds") long ageSeconds);
}
