package com.example.aichinese.service.ai;

/**
 * Sends one prompt to the text provider {@code target} names, with the settings the feature resolved to
 * ({@link AiAvailabilityService}). Never throws for a provider failure: the result carries a safe summary.
 */
@FunctionalInterface
public interface AiProviderClient {

    AiProviderResult generateText(AiTextTarget target, AiProviderPrompt prompt);
}
