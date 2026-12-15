package com.example.aichinese.entity.enums;

/** Where a Help & support request stands. */
public enum SupportRequestStatus {

    /** Awaiting a staff answer, including follow-ups and unconfirmed deliveries. */
    OPEN,

    /** Support answered in the inbox or by email. A learner follow-up returns the request to OPEN. */
    ANSWERED,

    /** Marked solved, or closed by itself. It takes no reply; support can reopen it (the Undo of "Mark as solved"). */
    SOLVED
}
