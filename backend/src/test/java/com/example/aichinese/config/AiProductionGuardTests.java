package com.example.aichinese.config;

import static com.example.aichinese.support.ConfigFixtures.environment;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Named.named;
import static org.junit.jupiter.params.provider.Arguments.arguments;

import java.util.function.Consumer;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * Unit coverage for {@code AiProductionGuard}: production no longer requires an AI server configuration (the admin AI
 * providers page configures features at runtime, and AI_ENABLE_REAL_PROVIDER=false is a valid kill switch), but an
 * invalid or unsafe one is still refused at startup.
 */
class AiProductionGuardTests {

    static Stream<Arguments> productionMisconfigurations() {
        return Stream.of(
                misconfiguration("unsupported provider",
                        properties -> properties.setProvider("unknown-provider"), "AI_PROVIDER"),
                misconfiguration("blank model name", properties -> properties.setModelName(" "), "AI_MODEL_NAME"),
                misconfiguration("placeholder API key",
                        properties -> properties.setApiKey("replace-with-your-deepseek-api-key"), "placeholder"),
                misconfiguration("HTTP base URL",
                        properties -> properties.setApiBaseUrl("http://api.deepseek.com"), "HTTPS"),
                misconfiguration("loopback base URL", properties -> {
                    properties.setProvider("openai-compatible");
                    properties.setApiBaseUrl("https://localhost:11434");
                }, "non-loopback public host"),
                // A URL the provider clients refuse would start production with every AI feature unavailable.
                misconfiguration("base URL with a query",
                        properties -> properties.setApiBaseUrl("https://api.deepseek.com?region=sg"), "query or fragment"),
                misconfiguration("base URL with a fragment",
                        properties -> properties.setApiBaseUrl("https://api.deepseek.com/v1#chat"), "query or fragment"),
                // openai-compatible has no endpoint of its own: its key must never go to OpenAI's.
                misconfiguration("openai-compatible key without a base URL", properties -> {
                    properties.setProvider("openai-compatible");
                    properties.setApiBaseUrl(null);
                }, "AI_API_BASE_URL must be configured for AI_PROVIDER=openai-compatible"));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("productionMisconfigurations")
    void prodProfileRejectsAnIncompleteOrUnsafeRealProviderConfiguration(
            Consumer<AiProperties> misconfiguration, String expectedMessage) {
        AiProperties properties = configuredProperties();
        misconfiguration.accept(properties);

        assertThatThrownBy(() -> new AiProductionGuard(environment("prod"), properties))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(expectedMessage);
    }

    @Test
    void malformedUrlsAreDiagnosedWithoutQuotingTheirPrivateContents() {
        AiProperties properties = configuredProperties();
        properties.setApiBaseUrl("https://example.test/invalid path?token=private-value");

        assertThatThrownBy(() -> new AiProductionGuard(environment("prod"), properties))
                .hasMessageContaining("AI_API_BASE_URL")
                .hasMessageNotContaining("private-value")
                .rootCause()
                .hasMessageNotContaining("private-value");
    }

    /** A key with an inner space (or a control or non-ASCII character) is not silently treated as "no key". */
    @Test
    void prodProfileRejectsAMalformedApiKeyWithoutQuotingIt() {
        AiProperties properties = configuredProperties();
        properties.setApiKey("sk-live abc123");

        assertThatThrownBy(() -> new AiProductionGuard(environment("prod"), properties))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("AI_API_KEY must contain only printable characters without spaces when the prod profile is"
                        + " active.");
        AiProperties keyOnly = new AiProperties();
        keyOnly.setApiKey("sk-été");
        assertThatThrownBy(() -> new AiProductionGuard(environment("prod"), keyOnly))
                .hasMessageContaining("AI_API_KEY")
                .hasMessageNotContaining("sk-");
    }

    @Test
    void prodProfileStartsWithoutAnyAiServerConfiguration() {
        AiProperties nothing = new AiProperties();
        assertThatCode(() -> new AiProductionGuard(environment("prod"), nothing)).doesNotThrowAnyException();

        AiProperties killSwitch = configuredProperties();
        killSwitch.setEnableRealProvider(false);
        assertThatCode(() -> new AiProductionGuard(environment("prod"), killSwitch)).doesNotThrowAnyException();

        AiProperties keyOnly = new AiProperties();
        keyOnly.setEnableRealProvider(true);
        keyOnly.setApiKey(" ");
        assertThatCode(() -> new AiProductionGuard(environment("prod"), keyOnly)).doesNotThrowAnyException();

        AiProperties compatibleWithoutKey = new AiProperties();
        compatibleWithoutKey.setProvider("openai-compatible");
        assertThatCode(() -> new AiProductionGuard(environment("prod"), compatibleWithoutKey))
                .doesNotThrowAnyException();
    }

    @Test
    void prodProfileStillRejectsAnUnsafeBaseUrlWithoutAKey() {
        AiProperties properties = new AiProperties();
        properties.setApiBaseUrl("http://localhost:11434");
        assertThatThrownBy(() -> new AiProductionGuard(environment("prod"), properties))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("AI_API_BASE_URL");
    }

    @Test
    void prodProfileAllowsProductionReadyRealProviderConfiguration() {
        assertThatCode(() -> new AiProductionGuard(environment("prod"), configuredProperties()))
                .doesNotThrowAnyException();
    }

    private static Arguments misconfiguration(String name, Consumer<AiProperties> change, String expectedMessage) {
        return arguments(named(name, change), expectedMessage);
    }

    private static AiProperties configuredProperties() {
        AiProperties properties = new AiProperties();
        properties.setEnableRealProvider(true);
        properties.setProvider("deepseek");
        properties.setApiBaseUrl("https://api.deepseek.com");
        properties.setApiKey("live-ai-key");
        properties.setModelName("deepseek-chat");
        return properties;
    }
}
