package com.example.aichinese.dto.ai;

import java.time.Instant;
import java.util.Map;

/**
 * The student's AI features ({@code features}: CHAT_TUTOR, XIAOMEI_CONVERSATION, QUIZ_GENERATOR, STORY_GENERATOR,
 * HANDWRITING_CHECK and PRONUNCIATION_CHECK, true when usable now), per-file upload limits in bytes, daily usage and
 * the AI notice.
 */
public record AiHelperStatusResponse(
        Map<String, Boolean> features,
        long audioUploadMaxBytes,
        long imageUploadMaxBytes,
        int usedToday,
        int dailyLimit,
        Instant dailyQuotaResetsAt,
        String aiNotice) {
}
