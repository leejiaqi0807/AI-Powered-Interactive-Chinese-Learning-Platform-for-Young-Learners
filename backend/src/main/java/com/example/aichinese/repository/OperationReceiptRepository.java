package com.example.aichinese.repository;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.OperationReceipt;

public interface OperationReceiptRepository extends JpaRepository<OperationReceipt, String> {

    @Modifying(flushAutomatically = true)
    @Query(value = """
            insert into operation_receipts (operation_id, actor_user_id, request_hash) values (:key, :actorId, :hash)
            on duplicate key update operation_id = operation_id
            """, nativeQuery = true)
    void lockOrCreate(@Param("key") String key, @Param("actorId") Long actorId, @Param("hash") String hash);

    /** A quota refusal happens before the provider is called; the same request can be admitted later. */
    @Modifying
    @Query("update OperationReceipt r set r.startedAt = null where r.id = :key and r.actor.id = :actorId and r.result is null")
    void releaseBeforeProvider(@Param("key") String key, @Param("actorId") Long actorId);

    /**
     * Up to {@code limit} receipts older than {@code days}, locked. The database sets and compares their time. Rows that
     * another transaction holds are left for the next run.
     */
    @Query(value = """
            select operation_id from operation_receipts
            where created_at < current_timestamp(6) - interval :days day
            order by created_at limit :limit
            for update skip locked
            """, nativeQuery = true)
    List<String> lockOlderThan(@Param("days") int days, @Param("limit") int limit);

    @Modifying
    @Query("delete from OperationReceipt r where r.actor.id = :userId")
    void eraseForAccount(@Param("userId") Long userId);
}
