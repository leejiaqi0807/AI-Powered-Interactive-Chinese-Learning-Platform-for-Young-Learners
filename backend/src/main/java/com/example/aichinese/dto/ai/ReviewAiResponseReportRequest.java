package com.example.aichinese.dto.ai;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.strip;

import java.time.Instant;

import com.example.aichinese.entity.enums.AiResponseReportStatus;
import com.example.aichinese.util.EnumLookups;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ReviewAiResponseReportRequest(
        @Schema(allowableValues = { "RESOLVED", "DISMISSED" })
        @NotBlank(message = "Review status is required.")
        @Size(max = 30, message = "Review status must be 30 characters or fewer.")
        String status,

        @NotBlank(message = "Reviewer note is required.")
        @Size(max = 1000, message = "Reviewer note must be 1000 characters or fewer.")
        String reviewerNote,

        @Schema(description = "The updatedAt value of the report the admin read. A stale decision returns 409.")
        Instant expectedUpdatedAt) {

    public ReviewAiResponseReportRequest(String status, String reviewerNote) {
        this(status, reviewerNote, null);
    }

    public ReviewAiResponseReportRequest {
        status = strip(status);
        reviewerNote = strip(reviewerNote);
    }

    @Override
    public String toString() {
        return "ReviewAiResponseReportRequest["
                + "status=" + EnumLookups.tryFrom(AiResponseReportStatus.class, status).orElse(null)
                + ", reviewerNote=" + redactLength(reviewerNote)
                + "]";
    }
}
