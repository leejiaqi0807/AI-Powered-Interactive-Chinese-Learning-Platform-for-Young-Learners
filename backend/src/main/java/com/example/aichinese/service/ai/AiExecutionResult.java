package com.example.aichinese.service.ai;

import com.example.aichinese.entity.enums.AiRequestStatus;

/** A validated text or feature-specific answer. Failed calls carry only the fixed message shown to the learner. */
public record AiExecutionResult<T>(AiRequestStatus status, T value, String userMessage) {

    public static final String UNAVAILABLE_MESSAGE = "AI Helper is currently unavailable. Please try again later.";

    @Override
    public String toString() {
        return "AiExecutionResult[status=" + status + "]";
    }

    public static <T> AiExecutionResult<T> success(T value) {
        return new AiExecutionResult<>(AiRequestStatus.SUCCESS, value, null);
    }

    public static <T> AiExecutionResult<T> unavailable(String userMessage) {
        return new AiExecutionResult<>(AiRequestStatus.UNAVAILABLE, null, userMessage);
    }

    public static <T> AiExecutionResult<T> failed(String userMessage) {
        return new AiExecutionResult<>(AiRequestStatus.FAILED, null, userMessage);
    }

    public boolean succeeded() {
        return status == AiRequestStatus.SUCCESS;
    }
}
