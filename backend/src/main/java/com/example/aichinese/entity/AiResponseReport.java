package com.example.aichinese.entity;

import java.time.LocalDateTime;

import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import com.example.aichinese.entity.base.BaseEntity;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiResponseReportReason;
import com.example.aichinese.entity.enums.AiResponseReportStatus;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.Lob;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "ai_response_reports")
public class AiResponseReport extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "student_user_id", nullable = false, updatable = false)
    private User studentUser;

    @Enumerated(EnumType.STRING)
    @Column(name = "feature_key", nullable = false, updatable = false, length = 40)
    private AiFeatureKey featureKey;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "reason_category", nullable = false, length = 40)
    private AiResponseReportReason reasonCategory;

    /**
     * What was reported: the id of the saved answer, check or plan, or a fingerprint of the two snapshots when only the
     * page had the text. Null for an older report. The id stays here when the learner deletes the item, and no other item
     * gets it.
     */
    @Column(name = "item_ref", updatable = false, length = 64,
            columnDefinition = "varchar(64) character set ascii collate ascii_bin")
    private String itemRef;

    @Column(name = "description", length = 1000)
    private String description;

    @Lob
    @Column(name = "prompt_snapshot", updatable = false, columnDefinition = "LONGTEXT")
    private String promptSnapshot;

    @Lob
    @Column(name = "ai_response_snapshot", nullable = false, updatable = false, columnDefinition = "LONGTEXT")
    private String aiResponseSnapshot;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "status", nullable = false, length = 30)
    private AiResponseReportStatus status = AiResponseReportStatus.PENDING_REVIEW;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "reviewer_user_id")
    private User reviewerUser;

    @Column(name = "reviewer_note", length = 1000)
    private String reviewerNote;

    @Column(name = "reviewed_at")
    private LocalDateTime reviewedAt;
}
