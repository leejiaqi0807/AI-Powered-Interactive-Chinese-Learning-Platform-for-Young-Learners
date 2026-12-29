package com.example.aichinese.entity;

import java.time.Duration;
import java.time.LocalDateTime;

import com.example.aichinese.entity.base.BaseEntity;
import com.example.aichinese.entity.enums.SupportDeliveryStatus;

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
 * One message in a support request's thread, from the requester or from support, with an optional screenshot.
 */
@Getter
@Setter
@Entity
@Table(name = "support_messages")
public class SupportMessage extends BaseEntity {

    /** The mail server answers well within this time (spring.mail.properties: 5 seconds a step). */
    private static final Duration DELIVERY_LIMIT = Duration.ofMinutes(2);

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "request_id", nullable = false, updatable = false)
    private SupportRequest request;

    /** The writer; null for a visitor's message. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "author_user_id", updatable = false)
    private User author;

    @Column(name = "from_support", nullable = false, updatable = false)
    private boolean fromSupport;

    /** The email delivery of a reply from support, set when the reply is saved; null for a requester's message. */
    @Enumerated(EnumType.STRING)
    @Column(name = "delivery_status")
    private SupportDeliveryStatus deliveryStatus;

    @Column(name = "body", nullable = false, updatable = false, length = 4000)
    private String body;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "attachment_file_id", updatable = false)
    private UploadedFile attachment;

    /**
     * The delivery as of {@code now}. A reply still PENDING after the limit lost its outcome (the server stopped while
     * mailing it): nobody will confirm it, so staff can publish it or send it again like any other UNCONFIRMED one.
     */
    public SupportDeliveryStatus deliveryStatusAt(LocalDateTime now) {
        boolean overdue = deliveryStatus == SupportDeliveryStatus.PENDING && getCreatedAt().isBefore(now.minus(DELIVERY_LIMIT));
        return overdue ? SupportDeliveryStatus.UNCONFIRMED : deliveryStatus;
    }
}
