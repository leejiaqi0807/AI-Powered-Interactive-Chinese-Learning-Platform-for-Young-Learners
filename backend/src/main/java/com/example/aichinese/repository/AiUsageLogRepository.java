package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.List;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import com.example.aichinese.dto.ai.AdminAiUsageLogResponse;
import com.example.aichinese.entity.AiUsageLog;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiRequestStatus;

public interface AiUsageLogRepository extends JpaRepository<AiUsageLog, Long> {

    String USAGE_ROWS = """
            select new com.example.aichinese.dto.ai.AdminAiUsageLogResponse(
                l.id, l.user.displayName, l.userRole, l.featureKey, l.status, l.errorSummary, l.createdAt)
            from AiUsageLog l
            where (:feature is null or l.featureKey = :feature)
              and (:status is null or l.status = :status)
              and (:role is null or l.userRole = :role)
            """;

    @Query(USAGE_ROWS)
    Page<AdminAiUsageLogResponse> findAdminPage(
            AiFeatureKey feature, AiRequestStatus status, String role, Pageable page);

    /** The same projection and filters without a count query for the capped CSV export. */
    @Query(USAGE_ROWS)
    List<AdminAiUsageLogResponse> findExportRows(
            AiFeatureKey feature, AiRequestStatus status, String role, Pageable limit);

    /** Requests of one feature with one result. */
    record FeatureStatusCount(AiFeatureKey feature, AiRequestStatus status, long count) {
    }

    /** Whether the user has a request of one feature with one result since a time (the plan's "Talk with Xiaomei this week"). */
    boolean existsByUserIdAndFeatureKeyAndStatusAndCreatedAtGreaterThanEqual(
            Long userId, AiFeatureKey featureKey, AiRequestStatus status, LocalDateTime since);

    @Query("""
            select new com.example.aichinese.repository.AiUsageLogRepository$FeatureStatusCount(
                    log.featureKey, log.status, count(log))
            from AiUsageLog log
            group by log.featureKey, log.status
            """)
    List<FeatureStatusCount> countByFeatureAndStatus();
}
