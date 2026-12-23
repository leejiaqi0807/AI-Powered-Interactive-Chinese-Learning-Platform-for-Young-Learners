package com.example.aichinese.dto.system;

import java.util.List;

/**
 * Public (unauthenticated) settings only; the moderation switches stay on the admin endpoint. {@code aiProviders} are
 * the providers learner and admin AI requests can reach now (the distinct providers of the available text and image
 * features, sorted: openai, anthropic, deepseek or openai-compatible; empty when none), so the privacy and
 * responsible-AI pages say what really leaves the server. {@code textConversationAvailable} covers Xiaomei's replies
 * and summaries independently of live video and the other text features, and {@code learningPlanAvailable} whether a
 * learner's goal is sent to write a plan. {@code handwritingProvider} is where photos
 * go to (null when the handwriting check is unavailable), {@code pronunciationAvailable} says whether recordings go to
 * Tencent's pronunciation assessment, and {@code liveVideoDeploymentId} is the public Tavus Embed deployment of the
 * live video call (null when it is unavailable). {@code supportScreenshotMaxBytes} is the largest screenshot the
 * support form takes.
 */
public record PublicPlatformSettingsResponse(
        String aiDisclaimerText,
        List<String> aiProviders,
        boolean textConversationAvailable,
        boolean learningPlanAvailable,
        String handwritingProvider,
        boolean pronunciationAvailable,
        String liveVideoDeploymentId,
        boolean emailDeliveryAvailable,
        long supportScreenshotMaxBytes) {
}
