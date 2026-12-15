package com.example.aichinese.entity.enums;

/** ACCEPTED means that the SMTP transport accepted the message. The recipient's inbox is outside the application. */
public enum SupportDeliveryStatus {
    PENDING, ACCEPTED, UNCONFIRMED,
    /** Published to the signed-in learner without sending email. */
    IN_APP
}
