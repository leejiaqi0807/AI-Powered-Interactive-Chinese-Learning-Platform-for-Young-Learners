package com.example.aichinese.service.ai;

import java.util.Map;

import org.springframework.http.HttpHeaders;

import com.example.aichinese.config.AiProperties;
import com.fasterxml.jackson.databind.JsonNode;

import lombok.RequiredArgsConstructor;

/** Stateless request and response formats. No keys, clients or connection pools per feature. */
@RequiredArgsConstructor
abstract class AiProtocol {

    private static final AiProtocol RESPONSES = new OpenAiResponses();
    private static final AiProtocol MESSAGES = new AnthropicMessages();
    private static final AiProtocol COMPLETIONS = new ChatCompletions();

    static final String FILTERED_ERROR = "Provider response was filtered.";
    static final String INCOMPLETE_ERROR = "Provider response was incomplete.";

    final String path;

    static AiProtocol forProvider(String provider) {
        return switch (provider) {
            case AiProperties.OPENAI -> RESPONSES;
            case AiProperties.ANTHROPIC -> MESSAGES;
            case AiProperties.DEEPSEEK, AiProperties.OPENAI_COMPATIBLE -> COMPLETIONS;
            case null, default -> null;
        };
    }

    abstract Map<String, Object> request(AiTextTarget target, int maxTokens, AiProviderPrompt prompt, HttpHeaders headers);

    final AiProviderResult parse(JsonNode response, boolean expectJson) {
        if (response == null || response.isNull()) {
            return AiProviderResult.failure("Provider returned an empty response body.");
        }
        return response.isObject() ? parseReply(response, expectJson)
                : AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR);
    }

    abstract AiProviderResult parseReply(JsonNode response, boolean expectJson);

    static Integer tokenCount(JsonNode count) {
        return count.canConvertToExactIntegral() && count.canConvertToInt() && count.intValue() >= 0
                ? count.intValue() : null;
    }

    /** The reply text as the result: a failure when it is missing or blank, otherwise stripped, with its token count. */
    static AiProviderResult textResult(String text, Integer tokens) {
        if (text == null || text.isBlank()) {
            return AiProviderResult.failure(AiGateway.EMPTY_REPLY_ERROR, tokens);
        }
        return AiProviderResult.success(text.strip(), tokens);
    }
}
