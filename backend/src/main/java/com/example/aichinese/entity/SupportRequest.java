package com.example.aichinese.entity;

import java.time.Duration;
import java.time.LocalDateTime;

import com.example.aichinese.entity.base.BaseEntity;
import com.example.aichinese.entity.enums.SupportClosedBy;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.entity.enums.SupportRequesterRole;
import com.example.aichinese.entity.enums.SupportTopic;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.Getter;
import lombok.Setter;

/**
 * A Help & support request (#1000 upwards) from a learner or a visitor (teacher accounts sent some before teachers were
 * removed), answered in the admin queue and by e-mail.
 */
@Getter
@Setter
@Entity
@Table(name = "support_requests", indexes = {
        @Index(name = "idx_support_requests_requester_created", columnList = "requester_user_id,created_at"),
        @Index(name = "idx_support_requests_status_updated", columnList = "request_status,updated_at,id"),
        @Index(name = "idx_support_requests_status_solved", columnList = "request_status,solved_at,id"),
        @Index(name = "idx_support_requests_requester_email", columnList = "requester_email"),
        @Index(name = "idx_support_requests_status_closes", columnList = "request_status,closes_at")
}, uniqueConstraints = {
        @UniqueConstraint(name = "uk_support_requests_number", columnNames = "request_number")
})
public class SupportRequest extends BaseEntity {

    private static final Duration AUTO_CLOSE_AFTER = Duration.ofDays(7);

    @Column(name = "request_number", nullable = false, updatable = false)
    private Integer number;

    /** The signed-in requester; null for a visitor. Deleting an account deletes its requests. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "requester_user_id", updatable = false)
    private User requester;

    /** Where a visitor's replies are e-mailed and what support sees; a snapshot taken when the request was sent. */
    @Column(name = "requester_email", nullable = false, updatable = false, length = 150)
    private String requesterEmail;

    /** The visitor's reply language. Signed-in requesters receive replies in their account language. */
    @Column(name = "requester_language", length = 10, updatable = false)
    private String requesterLanguage;

    @Enumerated(EnumType.STRING)
    @Column(name = "requester_role", nullable = false, updatable = false, length = 20)
    private SupportRequesterRole requesterRole;

    @Enumerated(EnumType.STRING)
    @Column(name = "request_topic", nullable = false, updatable = false, length = 20)
    private SupportTopic topic;

    @Column(name = "subject", nullable = false, updatable = false, length = 150)
    private String subject;

    @Enumerated(EnumType.STRING)
    @Column(name = "request_status", nullable = false, length = 20)
    private SupportRequestStatus status = SupportRequestStatus.OPEN;

    @Column(name = "last_support_reply_at")
    private LocalDateTime lastSupportReplyAt;

    /** While ANSWERED: when the request closes by itself if nobody replies. */
    @Column(name = "closes_at")
    private LocalDateTime closesAt;

    @Column(name = "solved_at")
    private LocalDateTime solvedAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "closed_by", length = 20)
    private SupportClosedBy closedBy;

    /** A delivered reply can finish after the request was solved. Keep its time without reopening the request. */
    public void recordSupportReply(LocalDateTime at) {
        lastSupportReplyAt = at;
        if (status != SupportRequestStatus.SOLVED) {
            status = SupportRequestStatus.ANSWERED;
            closesAt = at.plus(AUTO_CLOSE_AFTER);
            setUpdatedAt(at);
        }
    }

    /** Automatic closure takes effect at the deadline even if the request is checked later. */
    public void markSolved(SupportClosedBy by, LocalDateTime now) {
        solvedAt = by == SupportClosedBy.AUTO ? closesAt : now;
        closedBy = by;
        status = SupportRequestStatus.SOLVED;
        closesAt = null;
        setUpdatedAt(now);
    }

    /** A reopened, previously answered request keeps its deadline or gets another reply window if it has expired. */
    public void reopen(LocalDateTime now) {
        if (lastSupportReplyAt == null) {
            status = SupportRequestStatus.OPEN;
            closesAt = null;
        } else {
            status = SupportRequestStatus.ANSWERED;
            LocalDateTime previousDeadline = lastSupportReplyAt.plus(AUTO_CLOSE_AFTER);
            closesAt = previousDeadline.isAfter(now) ? previousDeadline : now.plus(AUTO_CLOSE_AFTER);
        }
        solvedAt = null;
        closedBy = null;
        setUpdatedAt(now);
    }
}
