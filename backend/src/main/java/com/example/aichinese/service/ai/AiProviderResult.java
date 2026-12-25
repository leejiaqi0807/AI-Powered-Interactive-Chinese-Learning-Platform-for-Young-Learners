package com.example.aichinese.service.ai;

/** A provider's answer: non-blank {@code text} on success, otherwise a safe {@code errorSummary} for the usage log. */
public record AiProviderResult(boolean success, String text, Integer tokenCount, String errorSummary) {

    static final String PROVIDER_FAILED_ERROR = "Provider request failed or timed out.";
    static final String STOPPED_ERROR = "Stopped before the answer arrived.";
    static final String EMPTY_REPLY_ERROR = "Provider response text was empty.";
    static final String FILTERED_ERROR = "Provider response was filtered.";
    static final String INCOMPLETE_ERROR = "Provider response was incomplete.";

    @Override
    public String toString() {
        return "AiProviderResult[success=" + success + ", tokenCount=" + tokenCount + "]";
    }

    public static AiProviderResult success(String text, Integer tokenCount) {
        return new AiProviderResult(true, text, tokenCount, null);
    }

    public static AiProviderResult failure(String errorSummary) {
        return failure(errorSummary, null);
    }

    public static AiProviderResult failure(String errorSummary, Integer tokenCount) {
        return new AiProviderResult(false, null, tokenCount, errorSummary);
    }
}
