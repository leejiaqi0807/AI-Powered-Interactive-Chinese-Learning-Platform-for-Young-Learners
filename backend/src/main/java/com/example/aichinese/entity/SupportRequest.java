package com.example.aichinese.entity;

import java.time.Duration;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;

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
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

/**
 * A Help & support request (#1000 upwards) from a learner or a visitor, answered in the admin queue and by e-mail.
 */
@Getter
@Setter
@Entity
@Table(name = "support_requests")
public class SupportRequest extends BaseEntity {

    private static final Duration AUTO_CLOSE_AFTER = Duration.ofDays(7);

    @Column(name = "request_number", nullable = false, updatable = false)
    private Integer number;

    /** The signed-in requester; null for a visitor. Deleting an account deletes its requests. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "requester_user_id", updatable = false)
    private User requester;

    /**
     * The address the request was sent from. Support shows and writes to it only for a visitor: a learner's address is
     * read from the account.
     */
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

    /** Since when the requester has waited for an answer: the queue's order. Null once support has answered. */
    @Column(name = "waiting_since")
    private LocalDateTime waitingSince;

    /** While ANSWERED: when the request closes by itself if nobody replies. */
    @Column(name = "closes_at")
    private LocalDateTime closesAt;

    @Column(name = "solved_at")
    private LocalDateTime solvedAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "closed_by", length = 20)
    private SupportClosedBy closedBy;

    /** A learner follow-up or an unconfirmed delivery leaves the request in the staff queue. */
    public void markWaiting() {
        status = SupportRequestStatus.OPEN;
        lastSupportReplyAt = null;
        closesAt = null;
        waitFrom(LocalDateTime.now());
        // A pending reply can leave an already open ticket otherwise unchanged.
        touch();
    }

    /** A delivered reply can finish after the request was solved. Keep its time without reopening the request. */
    public void recordSupportReply(LocalDateTime at) {
        lastSupportReplyAt = at;
        waitingSince = null;
        if (status != SupportRequestStatus.SOLVED) {
            status = SupportRequestStatus.ANSWERED;
            closesAt = at.plus(AUTO_CLOSE_AFTER);
        }
    }

    /** Read-only views also honor the deadline before the queue has applied the transition. */
    public boolean isAutoCloseDue(LocalDateTime now) {
        return status == SupportRequestStatus.ANSWERED && closesAt != null && !closesAt.isAfter(now);
    }

    /** Automatic closure takes effect at the deadline even if the request is checked later. */
    public void markSolved(SupportClosedBy by, LocalDateTime now) {
        solvedAt = by == SupportClosedBy.AUTO ? closesAt : now;
        closedBy = by;
        status = SupportRequestStatus.SOLVED;
        closesAt = null;
    }

    /** A reopened, previously answered request keeps its deadline or gets another reply window if it has expired. */
    public void reopen(LocalDateTime now) {
        if (lastSupportReplyAt == null) {
            status = SupportRequestStatus.OPEN;
            closesAt = null;
            waitFrom(now);
        } else {
            status = SupportRequestStatus.ANSWERED;
            LocalDateTime previousDeadline = lastSupportReplyAt.plus(AUTO_CLOSE_AFTER);
            closesAt = previousDeadline.isAfter(now) ? previousDeadline : now.plus(AUTO_CLOSE_AFTER);
        }
        solvedAt = null;
        closedBy = null;
    }

    /** Nobody loses their place in the queue: a requester who is waiting already goes on waiting. */
    public void waitFrom(LocalDateTime now) {
        if (waitingSince == null) {
            // A delayed admin notice compares this value to the one stored in DATETIME(6).
            waitingSince = now.truncatedTo(ChronoUnit.MICROS);
        }
    }
}
