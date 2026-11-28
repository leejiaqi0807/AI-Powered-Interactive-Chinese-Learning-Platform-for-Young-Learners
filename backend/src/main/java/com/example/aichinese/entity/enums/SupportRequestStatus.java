package com.example.aichinese.entity.enums;

/** Where a Help & support request stands. */
public enum SupportRequestStatus {

    /** Waiting for support: a new request, or a solved one reopened before support replied. */
    OPEN,

    /**
     * Support replied by e-mail; open until support replies again (resetting the 7-day window), marks it solved, or
     * it auto-closes after 7 days.
     */
    ANSWERED,

    /** Marked solved, or closed by itself. It takes no reply; support can reopen it (the Undo of "Mark as solved"). */
    SOLVED
}
