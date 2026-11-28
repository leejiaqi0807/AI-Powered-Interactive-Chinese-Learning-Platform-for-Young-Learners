package com.example.aichinese.dto.ai;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.strip;
import static com.example.aichinese.util.TextUtils.trimToNull;

import com.example.aichinese.util.LanguageCodes;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record AiQuizGeneratorRequest(
        @NotBlank(message = "Topic is required.")
        @Size(max = 200, message = "Topic must not exceed 200 characters.")
        String topic,
        @Min(value = 1, message = "Number of questions must be at least 1.")
        Integer numberOfQuestions,
        @Size(max = 20, message = "Language preference must not exceed 20 characters.")
        String languagePreference) {

    public AiQuizGeneratorRequest {
        topic = strip(topic);
        languagePreference = trimToNull(languagePreference);
    }

    @Override
    public String toString() {
        return "AiQuizGeneratorRequest[topic=" + redactLength(topic)
                + ", numberOfQuestions=" + numberOfQuestions
                + ", languagePreference=" + LanguageCodes.normalize(languagePreference)
                + "]";
    }
}
