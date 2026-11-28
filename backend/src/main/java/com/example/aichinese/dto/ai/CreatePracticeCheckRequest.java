package com.example.aichinese.dto.ai;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.strip;
import static com.example.aichinese.util.TextUtils.trimToNull;

import com.example.aichinese.entity.enums.EnumLookups;
import com.example.aichinese.entity.enums.PracticeCheckType;
import com.example.aichinese.util.LanguageCodes;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

/** Non-file multipart fields for a pronunciation or handwriting practice check, trimmed before validation. */
public record CreatePracticeCheckRequest(
        @NotBlank(message = "Check type is required.")
        @Size(max = 20, message = "Check type must not exceed 20 characters.")
        String type,

        @NotBlank(message = "Target text is required.")
        @Size(max = 100, message = "Target text must not exceed 100 characters.")
        String targetText,

        @Positive(message = "Lesson id must be positive.")
        Long lessonId,

        @Size(max = 20, message = "Language preference must not exceed 20 characters.")
        String languagePreference) {

    public CreatePracticeCheckRequest {
        type = strip(type);
        targetText = strip(targetText);
        languagePreference = trimToNull(languagePreference);
    }

    @Override
    public String toString() {
        return "CreatePracticeCheckRequest[type=" + EnumLookups.tryFrom(PracticeCheckType.class, type).orElse(null)
                + ", targetText=" + redactLength(targetText)
                + ", lessonId=" + lessonId
                + ", languagePreference=" + LanguageCodes.normalize(languagePreference) + "]";
    }
}
