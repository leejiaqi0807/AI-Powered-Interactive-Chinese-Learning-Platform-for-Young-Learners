package com.example.aichinese.service.ai;

import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.example.aichinese.config.AiProperties;

/**
 * The one {@link AiProviderClient} bean: a {@link RoutingAiProviderClient} that sends each request to the client of
 * the provider its feature resolved to (the OpenAI Responses API for {@code openai}, Claude through the Anthropic SDK
 * for {@code anthropic}, Chat Completions for the alternatives). The clients are stateless per provider: the base URL,
 * key, model and effort come with each request; the timeout and output length stay server configuration.
 */
@Configuration(proxyBeanMethods = false)
public class AiProviderConfig {

    @Bean
    public RoutingAiProviderClient aiProviderClient(AiProperties aiProperties, RestTemplateBuilder restTemplateBuilder) {
        return new RoutingAiProviderClient(
                new OpenAiResponsesAiProviderClient(aiProperties, restTemplateBuilder),
                new AnthropicAiProviderClient(aiProperties),
                new OpenAiCompatibleAiProviderClient(aiProperties, restTemplateBuilder));
    }
}
