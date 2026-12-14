package com.example.aichinese.dto.account;

/**
 * The e-mail notifications a user can switch off: an admin's "Daily summary" ({@code reviewQueues}: AI reports and
 * support requests waiting). Learners have no optional email subscriptions, so this preference is
 * null for them, and ignored in a learner's request.
 */
public record NotificationPreferencesDto(Boolean reviewQueues) {
}
