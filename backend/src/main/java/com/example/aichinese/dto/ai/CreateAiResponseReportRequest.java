package com.example.aichinese.dto.ai;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.strip;
import static com.example.aichinese.util.TextUtils.trimToNull;

import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiResponseReportReason;
import com.example.aichinese.entity.enums.EnumLookups;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

/**
 * A student's report of an AI answer. An Ask SparkBot answer is named by {@code chatMessageId} and a practice score
 * by {@code practiceCheckId} (the server attaches what was asked and answered); a Xiaomei reply, a quiz, a story, a
 * learning-plan note or a hint is attached as the snapshots the page shows, a plan note with its {@code learningPlanId}.
 */
public record CreateAiResponseReportRequest(
        @Positive(message = "Chat message id must be positive.")
        Long chatMessageId,

        @Positive(message = "Practice check id must be positive.")
        Long practiceCheckId,

        @Positive(message = "Learning plan id must be positive.")
        Long learningPlanId,

        @Schema(allowableValues = {
                "CHAT_TUTOR", "XIAOMEI_CONVERSATION", "QUIZ_GENERATOR", "STORY_GENERATOR",
                "PRACTICE_CHECK", "LEARNING_PLAN", "HINT"
        })
        @NotBlank(message = "AI feature key is required.")
        @Size(max = 100, message = "AI feature key must be 100 characters or fewer.")
        String featureKey,

        @Schema(implementation = AiResponseReportReason.class)
        @NotBlank(message = "Report reason category is required.")
        @Size(max = 40, message = "Report reason category must be 40 characters or fewer.")
        String reasonCategory,

        @Size(max = 1000, message = "Description must be 1000 characters or fewer.")
        String description,

        @Size(max = 4000, message = "Prompt snapshot must be 4000 characters or fewer.")
        String promptSnapshot,

        @Size(max = 4000, message = "AI response snapshot must be 4000 characters or fewer.")
        String aiResponseSnapshot) {

    public CreateAiResponseReportRequest {
        featureKey = strip(featureKey);
        reasonCategory = strip(reasonCategory);
        description = trimToNull(description);
        promptSnapshot = trimToNull(promptSnapshot);
        aiResponseSnapshot = trimToNull(aiResponseSnapshot);
    }

    @Override
    public String toString() {
        return "CreateAiResponseReportRequest["
                + "chatMessageId=" + chatMessageId
                + ", practiceCheckId=" + practiceCheckId
                + ", learningPlanId=" + learningPlanId
                + ", featureKey=" + EnumLookups.tryFrom(AiFeatureKey.class, featureKey).orElse(null)
                + ", reasonCategory=" + EnumLookups.tryFrom(AiResponseReportReason.class, reasonCategory).orElse(null)
                + ", description=" + redactLength(description)
                + ", promptSnapshot=" + redactLength(promptSnapshot)
                + ", aiResponseSnapshot=" + redactLength(aiResponseSnapshot)
                + "]";
    }
}
