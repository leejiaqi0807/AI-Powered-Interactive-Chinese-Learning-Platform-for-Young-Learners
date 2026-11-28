package com.example.aichinese.dto.support;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.dto.DtoNormalization.sanitizeMultiline;
import static com.example.aichinese.util.TextUtils.normalizeEmail;

import java.util.UUID;

import com.example.aichinese.dto.DtoNormalization;
import com.example.aichinese.entity.enums.SupportTopic;
import com.example.aichinese.util.LanguageCodes;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * "Send us a message" on the public Help page: replies go to this e-mail address, written in {@code language}, the
 * page's interface language (optional; a value other than en, ms or zh-CN counts as none, and the replies are English).
 */
public record VisitorSupportRequest(
        @NotBlank(message = "Email is required")
        @Email(regexp = DtoNormalization.SAFE_EMAIL_CHARS_PATTERN, message = "Email format is invalid")
        @Size(max = 150, message = "Email must be at most 150 characters")
        String email,

        @NotNull(message = "Choose a topic.")
        SupportTopic topic,

        @NotBlank(message = "Tell us what happened.")
        @Size(max = 4000, message = "The message must be 4000 characters or fewer.")
        String message,

        String language,
        UUID operationId) {

    public VisitorSupportRequest(String email, SupportTopic topic, String message, String language) {
        this(email, topic, message, language, null);
    }

    public VisitorSupportRequest {
        email = normalizeEmail(email);
        message = sanitizeMultiline(message);
        language = LanguageCodes.normalize(language);
    }

    @Override
    public String toString() {
        return "VisitorSupportRequest[email=" + redactValue(email)
                + ", topic=" + topic
                + ", message=" + redactLength(message)
                + ", language=" + language + "]";
    }
}
