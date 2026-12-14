package com.example.aichinese.service.ai;

/**
 * Where one text or image request goes: the provider, its base URL (already checked and normalised), the API key, the
 * model, and Claude's effort (null sends none). The timeout and the output length stay server configuration. Built only
 * by {@link AiAvailabilityService}, which checks the settings first.
 */
public record AiTextTarget(String provider, String baseUrl, String apiKey, String model, String effort) {

    boolean complete() {
        return provider != null && baseUrl != null && apiKey != null && model != null;
    }

    @Override
    public String toString() {
        return "AiTextTarget[provider=" + provider + ", model=" + model + "]";
    }
}
