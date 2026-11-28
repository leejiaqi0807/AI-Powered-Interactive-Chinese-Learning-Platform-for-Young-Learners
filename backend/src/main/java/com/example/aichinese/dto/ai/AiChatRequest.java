package com.example.aichinese.dto.ai;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.sanitizeMultiline;
import static com.example.aichinese.util.TextUtils.trimToNull;

import com.example.aichinese.util.LanguageCodes;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

public record AiChatRequest(
        @NotBlank(message = "Message is required.")
        @Size(max = 2000, message = "Message must not exceed 2000 characters.")
        String message,
        @Size(max = 20, message = "Language preference must not exceed 20 characters.")
        String languagePreference,
        @Positive(message = "Session id must be positive.")
        Long sessionId) {

    public AiChatRequest {
        message = sanitizeMultiline(message);
        languagePreference = trimToNull(languagePreference);
    }

    @Override
    public String toString() {
        return "AiChatRequest[message=" + redactLength(message)
                + ", languagePreference=" + LanguageCodes.normalize(languagePreference)
                + ", sessionId=" + sessionId + "]";
    }
}
