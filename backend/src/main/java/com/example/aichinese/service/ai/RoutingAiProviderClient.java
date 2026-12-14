package com.example.aichinese.service.ai;

import jakarta.annotation.PreDestroy;

import com.example.aichinese.config.AiProperties;

/** Sends a request to the client of its provider; an unsupported provider gets a "not configured" failure. */
public class RoutingAiProviderClient implements AiProviderClient {

    private final OpenAiResponsesAiProviderClient openAi;
    private final AnthropicAiProviderClient anthropic;
    private final OpenAiCompatibleAiProviderClient chatCompletions;

    RoutingAiProviderClient(OpenAiResponsesAiProviderClient openAi, AnthropicAiProviderClient anthropic,
            OpenAiCompatibleAiProviderClient chatCompletions) {
        this.openAi = openAi;
        this.anthropic = anthropic;
        this.chatCompletions = chatCompletions;
    }

    @Override
    public AiProviderResult generateText(AiTextTarget target, AiProviderPrompt prompt) {
        AiProviderClient client = target == null ? null : clientFor(target.provider());
        return client == null
                ? AiProviderResult.failure(AiProviderCalls.NOT_CONFIGURED_ERROR)
                : client.generateText(target, prompt);
    }

    /** The client of {@code provider}, null for an unsupported one. */
    public AiProviderClient clientFor(String provider) {
        if (provider == null) {
            return null;
        }
        return switch (provider) {
            case AiProperties.OPENAI -> openAi;
            case AiProperties.ANTHROPIC -> anthropic;
            case AiProperties.DEEPSEEK, AiProperties.OPENAI_COMPATIBLE -> chatCompletions;
            default -> null;
        };
    }

    @PreDestroy
    void close() {
        openAi.close();
        anthropic.close();
        chatCompletions.close();
    }
}
