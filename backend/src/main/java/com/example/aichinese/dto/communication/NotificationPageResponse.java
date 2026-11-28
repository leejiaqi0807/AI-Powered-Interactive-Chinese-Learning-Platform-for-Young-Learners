package com.example.aichinese.dto.communication;

import com.example.aichinese.dto.PageResponse;
import com.fasterxml.jackson.annotation.JsonUnwrapped;

/** The filtered page and the account-wide counts, read from the same database snapshot. */
public record NotificationPageResponse(@JsonUnwrapped PageResponse<NotificationResponse> page, Counts counts) {

    public record Counts(long read, long unread) {
    }
}
