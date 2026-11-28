package com.example.aichinese.dto.support;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.sanitizeMultiline;

import java.util.UUID;

import com.example.aichinese.entity.enums.SupportTopic;
import com.example.aichinese.util.AiInputSanitizer;
import com.example.aichinese.util.TextUtils;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * A signed-in learner's "Report a problem" form (sent as multipart, with an optional screenshot); support answers by
 * e-mail.
 */
public record CreateSupportRequest(
        @NotNull(message = "Choose a topic.")
        SupportTopic topic,

        @NotBlank(message = "Add a subject.")
        @Size(max = 150, message = "The subject must be 150 characters or fewer.")
        String subject,

        @NotBlank(message = "Tell us what happened.")
        @Size(max = 4000, message = "The message must be 4000 characters or fewer.")
        String message,
        UUID operationId) {

    public CreateSupportRequest(SupportTopic topic, String subject, String message) {
        this(topic, subject, message, null);
    }

    public CreateSupportRequest {
        subject = TextUtils.collapseWhitespaceToNull(AiInputSanitizer.sanitizeUnbounded(subject));
        message = sanitizeMultiline(message);
    }

    @Override
    public String toString() {
        return "CreateSupportRequest[topic=" + topic
                + ", subject=" + redactLength(subject)
                + ", message=" + redactLength(message) + "]";
    }
}
