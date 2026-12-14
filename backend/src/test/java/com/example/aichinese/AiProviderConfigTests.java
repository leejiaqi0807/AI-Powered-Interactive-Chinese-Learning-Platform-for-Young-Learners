package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.web.client.RestTemplateBuilder;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.service.ai.AiAvailabilityService;
import com.example.aichinese.service.ai.AiTestSupport;
import com.example.aichinese.service.ai.AiProviderClient;
import com.example.aichinese.service.ai.AiProviderConfig;
import com.example.aichinese.service.ai.AnthropicAiProviderClient;
import com.example.aichinese.service.ai.OpenAiCompatibleAiProviderClient;
import com.example.aichinese.service.ai.OpenAiResponsesAiProviderClient;

/**
 * The default "openai" provider uses the OpenAI Responses API client named in the proposal; "anthropic" uses the
 * Claude client; alternative Chat Completions providers use the compatible client (one stateless client per provider,
 * chosen per request by the router). An unknown name is rejected by the availability check and the production guard ({@code OpenAiCompatibleAiProviderClientTests},
 * {@code AiProductionGuardTests}).
 */
class AiProviderConfigTests {

    @Test
    void defaultProviderUsesOpenAiResponsesClient() {
        assertThat(client(new AiProperties().normalizedProvider())).isInstanceOf(OpenAiResponsesAiProviderClient.class);
        assertThat(client("openai")).isInstanceOf(OpenAiResponsesAiProviderClient.class);
        assertThat(client("unknown-provider")).isNull();
        assertThat(client(null)).isNull();
    }

    @Test
    void anthropicProviderUsesClaudeClientWithItsOwnEndpointAndReadsPhotos() {
        assertThat(client("anthropic")).isInstanceOf(AnthropicAiProviderClient.class);

        AiProperties properties = new AiProperties();
        properties.setProvider("anthropic");
        properties.setApiBaseUrl(" ");
        properties.setApiKey("test-key");
        properties.setModelName("claude-opus-5-5");
        properties.setEnableRealProvider(true);
        // Switching AI_PROVIDER alone never sends the Anthropic key to OpenAI's endpoint.
        assertThat(properties.normalizedApiBaseUrl()).isEqualTo("https://api.anthropic.com");
        AiAvailabilityService availability = AiTestSupport.availability(properties);
        assertThat(availability.resolve(AiFeature.CHAT_TUTOR).available()).isTrue();
        assertThat(availability.resolve(AiFeature.HANDWRITING_CHECK).available()).isTrue();
        assertThat(availability.resolve(AiFeature.CHAT_TUTOR).text().baseUrl()).isEqualTo("https://api.anthropic.com");

        properties.setProvider("openai");
        assertThat(properties.normalizedApiBaseUrl()).isEqualTo("https://api.openai.com/v1");
    }

    @Test
    void effortAcceptsClaudeLevelsOrBlank() {
        AiProperties properties = new AiProperties();
        assertThat(properties.getEffort()).isEqualTo("low");
        properties.setEffort(" HIGH ");
        assertThat(properties.getEffort()).isEqualTo("high");
        properties.setEffort("");
        assertThat(properties.getEffort()).isNull();
        assertThatIllegalArgumentException().isThrownBy(() -> properties.setEffort("extreme"));
    }

    @Test
    void alternativeProvidersUseOpenAiCompatibleClient() {
        assertThat(client("deepseek")).isInstanceOf(OpenAiCompatibleAiProviderClient.class);
        assertThat(client("openai-compatible")).isInstanceOf(OpenAiCompatibleAiProviderClient.class);
    }

    @Test
    void configurationDiagnosticsOmitCredentialsEvenInAMisconfiguredUrl() {
        AiProperties properties = new AiProperties();
        properties.setApiKey("test-key");
        properties.setApiBaseUrl("https://example.test/api?token=private-value");

        assertThat(properties.toString()).contains("provider=openai").doesNotContain("test-key", "private-value");
    }

    @Test
    void privateKeyFileCanBeFilledRotatedAndClearedWithoutRestarting(@TempDir Path directory) throws IOException {
        Path file = directory.resolve("openai-api-key.txt");
        AiProperties properties = new AiProperties();
        properties.setApiKeyFile(file);
        assertThat(properties.getApiKey()).isNull();

        Files.writeString(file, "\uFEFFfirst-test-key\r\n");
        assertThat(properties.getApiKey()).isEqualTo("first-test-key");
        assertThat(properties.toString()).doesNotContain("first-test-key");
        Files.writeString(file, "second-test-key");
        assertThat(properties.getApiKey()).isEqualTo("second-test-key");

        properties.setApiKey("explicit-test-key");
        assertThat(properties.getApiKey()).isEqualTo("explicit-test-key");
        properties.setApiKey("malformed\nkey");
        assertThat(properties.getApiKey()).isNull();
        properties.setApiKey("key with spaces");
        assertThat(properties.getApiKey()).isNull();
        properties.setApiKey(null);
        assertThat(properties.getApiKey()).isEqualTo("second-test-key");
        Files.writeString(file, "two\nlines");
        assertThat(properties.getApiKey()).isNull();
        Files.writeString(file, "  \r\n");
        assertThat(properties.getApiKey()).isNull();
    }

    @Test
    void deepSeekUsesItsOwnEndpointWhenNoBaseUrlIsConfigured() {
        AiProperties properties = new AiProperties();
        properties.setProvider("deepseek");
        assertThat(properties.normalizedApiBaseUrl()).isEqualTo("https://api.deepseek.com");
    }

    private static AiProviderClient client(String provider) {
        return new AiProviderConfig().aiProviderClient(new AiProperties(), new RestTemplateBuilder()).clientFor(provider);
    }
}
