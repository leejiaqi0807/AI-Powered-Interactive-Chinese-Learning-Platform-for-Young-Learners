package com.example.aichinese.service.ai;

import java.util.Base64;
import java.util.List;

import com.example.aichinese.entity.enums.AiChatSenderRole;

/**
 * Provider-neutral request passed to the {@link AiProviderClient}.
 *
 * @param image optional learner image (for example a handwriting photo); {@code null} for
 *              text-only requests. Only the OpenAI Responses and Claude protocols send it; AiAvailabilityService
 *              offers image analysis for those providers only.
 */
public record AiProviderPrompt(
        String featureKey,
        String systemInstruction,
        String userPrompt,
        boolean expectJson,
        List<AiMessage> messageHistory,
        AiImageInput image) {

    @Override
    public String toString() {
        return "AiProviderPrompt[featureKey=" + featureKey + ", expectJson=" + expectJson + ", hasImage=" + (image != null) + "]";
    }

    /** An earlier turn of the conversation: the learner is USER, SparkBot or Xiaomei ASSISTANT. */
    public record AiMessage(AiChatSenderRole role, String content) {
        @Override
        public String toString() {
            return "AiMessage[role=" + role + "]";
        }
    }

    /**
     * Image bytes plus MIME type ({@code image/png} or {@code image/jpeg}).
     */
    public record AiImageInput(byte[] data, String mimeType) {

        /** {@code data:<mime>;base64,<payload>} as accepted by the OpenAI Responses API. */
        public String toDataUrl() {
            return "data:" + mimeType + ";base64," + Base64.getEncoder().encodeToString(data);
        }
    }
}
