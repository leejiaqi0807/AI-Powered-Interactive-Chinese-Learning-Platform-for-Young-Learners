package com.example.aichinese.entity;

import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import com.example.aichinese.entity.base.BaseEntity;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiRequestStatus;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "ai_usage_logs", indexes = {
        @Index(name = "idx_ai_usage_logs_feature_status", columnList = "feature_key,status"),
        @Index(name = "idx_ai_usage_logs_created_at", columnList = "created_at"),
        @Index(name = "idx_ai_usage_logs_status_created_at", columnList = "status,created_at"),
        @Index(name = "idx_ai_usage_logs_user_feature_created", columnList = "user_id,feature_key,created_at")
})
public class AiUsageLog extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false, updatable = false)
    private User user;

    @Enumerated(EnumType.STRING)
    @Column(name = "feature_key", nullable = false, updatable = false, length = 40)
    private AiFeatureKey featureKey;

    @Column(name = "provider_name", updatable = false, length = 100)
    private String providerName;

    @Column(name = "model_name", updatable = false, length = 120)
    private String modelName;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "status", nullable = false, updatable = false, length = 50)
    private AiRequestStatus status;

    @Column(name = "token_count", updatable = false)
    private Integer tokenCount;

    @Column(name = "user_role", nullable = false, updatable = false, length = 50)
    private String userRole;

    @Column(name = "language_preference", updatable = false, length = 20)
    private String languagePreference;

    @Column(name = "input_summary", updatable = false, length = 500)
    private String inputSummary;

    @Column(name = "output_summary", updatable = false, length = 500)
    private String outputSummary;

    @Column(name = "error_summary", updatable = false, length = 255)
    private String errorSummary;
}
