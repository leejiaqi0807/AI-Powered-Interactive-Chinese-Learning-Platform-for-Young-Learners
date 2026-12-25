package com.example.aichinese;

import static com.example.aichinese.service.ai.AiTestSupport.generate;
import static com.example.aichinese.support.StubHttpServer.requestBody;
import static com.example.aichinese.support.StubHttpServer.respondJson;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Named.named;
import static org.junit.jupiter.params.provider.Arguments.arguments;

import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.service.ai.AiAvailabilityService;
import com.example.aichinese.service.ai.AiFeatureProblem;
import com.example.aichinese.service.ai.AiRoute;
import com.example.aichinese.service.ai.AiTestSupport;
import com.example.aichinese.service.ai.AiProviderPrompt;
import com.example.aichinese.service.ai.AiProviderResult;
import com.example.aichinese.support.StubHttpServer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Unit coverage for Chat Completions -
 * proves the never-throw contract (missing key / model / endpoint
 * surface as failure results rather than exceptions) and the
 * HTTPS-only endpoint integrity check (HTTP only allowed for
 * loopback hosts used by integration tests).
 */
class OpenAiCompatibleAiProviderClientTests {

    private static final String PROVIDER_OPENAI_COMPATIBLE = "openai-compatible";
    private static final String API_BASE_URL = "https://api.deepseek.com";
    private static final String QUERY_API_BASE_URL = API_BASE_URL + "?api_key=leaky";
    private static final String FRAGMENT_API_BASE_URL = API_BASE_URL + "#fragment";
    private static final String NON_LOOPBACK_HTTP_API_BASE_URL = "http://api.deepseek.com";
    private static final String API_KEY = "test-api-key";
    private static final String MODEL_NAME = "deepseek-chat";
    private static final String CHAT_COMPLETIONS_PATH = "/chat/completions";

    static Stream<Arguments> misconfiguredProviders() {
        return Stream.of(
                misconfiguration("missing API key", properties -> properties.setApiKey(" ")),
                misconfiguration("missing model name", properties -> properties.setModelName(" ")),
                misconfiguration("invalid base URL", properties -> properties.setApiBaseUrl("not-a-url")),
                misconfiguration("base URL with a query", properties -> properties.setApiBaseUrl(QUERY_API_BASE_URL)),
                misconfiguration("base URL with a fragment", properties -> properties.setApiBaseUrl(FRAGMENT_API_BASE_URL)),
                misconfiguration("non-loopback HTTP base URL",
                        properties -> properties.setApiBaseUrl(NON_LOOPBACK_HTTP_API_BASE_URL)));
    }

    /** A misconfiguration is a failure result, found before the API key is sent anywhere. */
    @ParameterizedTest(name = "{0}")
    @MethodSource("misconfiguredProviders")
    void misconfiguredProviderReturnsFailureInsteadOfThrowing(Consumer<AiProperties> misconfiguration) {
        AiProperties properties = configuredProperties();
        misconfiguration.accept(properties);

        AiProviderResult result = generate(properties, prompt(false));

        assertProviderFailure(result, "AI provider is not configured.");
    }

    @ParameterizedTest
    @ValueSource(strings = {"9223372036854775807", "3.5"})
    void successfulLoopbackRequestBuildsOpenAiCompatiblePayloadAndIgnoresInvalidTokenCount(String tokenCount)
            throws Exception {
        AtomicReference<String> sentBody = new AtomicReference<>();
        AtomicReference<String> authorizationHeader = new AtomicReference<>();
        try (StubHttpServer server = StubHttpServer.start(CHAT_COMPLETIONS_PATH, exchange -> {
            authorizationHeader.set(exchange.getRequestHeaders().getFirst("Authorization"));
            sentBody.set(requestBody(exchange));
            respondJson(exchange, """
                    {"choices":[{"message":{"content":"你好！"}}],"usage":{"total_tokens":%s}}
                    """.formatted(tokenCount));
        })) {
            AiProperties properties = configuredProperties();
            properties.setApiBaseUrl(server.baseUrl());
            properties.setProvider(PROVIDER_OPENAI_COMPATIBLE);

            AiProviderResult result = generate(properties, new AiProviderPrompt(
                    "CHAT_TUTOR",
                    "System instruction",
                    "Say hello",
                    true,
                    List.of(new AiProviderPrompt.AiMessage("assistant", "Previous answer")),
                    null));

            assertThat(result.success()).isTrue();
            assertThat(result.text()).isEqualTo("你好！");
            assertThat(result.tokenCount()).isNull();
            assertThat(authorizationHeader.get()).isEqualTo("Bearer " + API_KEY);
            ObjectMapper json = new ObjectMapper();
            JsonNode body = json.readTree(sentBody.get());
            assertThat(body.path("model").textValue()).isEqualTo(MODEL_NAME);
            assertThat(body.path("messages")).isEqualTo(json.readTree("""
                    [{"role":"system","content":"System instruction"},
                     {"role":"assistant","content":"Previous answer"},
                     {"role":"user","content":"Say hello"}]
                    """));
            assertThat(body.at("/response_format/type").textValue()).isEqualTo("json_object");
        }
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            false | {"choices":[{"message":{"content":""}}],"usage":{"total_tokens":17}} | Provider response text was empty. | 17
            false | {"choices":[{"message":{"content":"\\u00a0\\ufeff"}}],"usage":{"total_tokens":13}} | Provider response text was empty. | 13
            false | {"choices":[{"finish_reason":"length","message":{"content":"\\u200b"}}],"usage":{"total_tokens":19}} | Provider response text was empty. | 19
            false | {"choices":[{"finish_reason":"content_filter","message":{"content":"partial"}}],"usage":{"total_tokens":21}} | Provider response was filtered. | 21
            false | {"choices":[{"finish_reason":" content_filter\u00a0","message":{"content":"partial"}}],"usage":{"total_tokens":6}} | Provider response was filtered. | 6
            true  | {"choices":[{"finish_reason":"length","message":{"content":"{\\"title\\":\\"trun"}}],"usage":{"total_tokens":99}} | Provider response was incomplete. | 99
            false | {"choices":[{"finish_reason":"stop","message":{"content":null,"refusal":"Cannot comply"}}],"usage":{"total_tokens":14}} | Provider response was filtered. | 14
            """)
    void unusableProviderResponseReturnsFailureWithTokenCount(
            boolean expectJson, String responseJson, String expectedErrorSummary, int expectedTokens) throws Exception {
        try (StubHttpServer server = StubHttpServer.start(CHAT_COMPLETIONS_PATH,
                exchange -> respondJson(exchange, responseJson))) {
            AiProperties properties = configuredProperties();
            properties.setApiBaseUrl(server.baseUrl());

            AiProviderResult result = generate(properties, prompt(expectJson));

            assertProviderFailure(result, expectedErrorSummary);
            assertThat(result.tokenCount()).isEqualTo(expectedTokens);
        }
    }

    @Test
    void aChatAnswerCutAtTheOutputLimitSaysSo() throws Exception {
        try (StubHttpServer server = StubHttpServer.start(CHAT_COMPLETIONS_PATH, exchange -> respondJson(exchange, """
                {"choices":[{"finish_reason":"length","message":{"content":"了 marks a comp"}}]}
                """))) {
            AiProperties properties = configuredProperties();
            properties.setApiBaseUrl(server.baseUrl());
            assertThat(generate(properties, prompt(false)).text()).isEqualTo("了 marks a comp…");
        }
    }

    @Test
    void availabilityRejectsUnknownProviderBeforeRuntimeRoutingFallback() {
        AiProperties properties = configuredProperties();
        properties.setEnableRealProvider(true);
        properties.setProvider("unknown-provider");

        AiRoute availability = AiTestSupport.availability(properties).resolve(AiFeature.CHAT_TUTOR);

        assertThat(availability.available()).isFalse();
        assertThat(availability.problem()).isEqualTo(AiFeatureProblem.NOT_CONFIGURED);
        assertThat(AiTestSupport.availability(properties).resolve(AiFeature.HANDWRITING_CHECK).available()).isFalse();
    }

    /** The status endpoint only advertises an AI provider with a usable base URL. */
    @ParameterizedTest
    @ValueSource(strings = {NON_LOOPBACK_HTTP_API_BASE_URL, QUERY_API_BASE_URL, FRAGMENT_API_BASE_URL,
            "https://api.example.test:65536/v1"})
    void availabilityUsesSameBaseUrlRulesAsProviderClient(String apiBaseUrl) {
        AiProperties properties = configuredProperties();
        properties.setEnableRealProvider(true);
        properties.setApiBaseUrl(apiBaseUrl);

        AiRoute availability = AiTestSupport.availability(properties).resolve(AiFeature.CHAT_TUTOR);

        assertThat(availability.available()).isFalse();
        assertThat(availability.unavailableReason()).contains("base URL");
        assertThat(availability.problem()).isEqualTo(AiFeatureProblem.INVALID_URL);
    }

    @Test
    void availabilityAllowsLoopbackHttpForLocalProviderTestsOnly() {
        AiProperties properties = configuredProperties();
        properties.setEnableRealProvider(true);
        properties.setProvider(PROVIDER_OPENAI_COMPATIBLE);
        properties.setApiBaseUrl("http://localhost:11434");

        AiAvailabilityService settings = AiTestSupport.availability(properties);
        AiRoute availability = settings.resolve(AiFeature.CHAT_TUTOR);

        assertThat(availability.available()).isTrue();
        assertThat(availability.provider()).isEqualTo(PROVIDER_OPENAI_COMPATIBLE);
        assertThat(settings.resolve(AiFeature.HANDWRITING_CHECK).available()).isFalse();
    }

    @Test
    void aiPropertiesRejectUnsafeTimeoutAndTokenBounds() {
        AiProperties properties = configuredProperties();

        assertThatThrownBy(() -> properties.setTimeoutSeconds(0))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("timeout");
        // Leave time between the provider deadline, the 45 s chat stream timeout and the 50 s browser timeout.
        assertThatThrownBy(() -> properties.setTimeoutSeconds(41))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("AI timeout must be between 1 and 40 seconds.");
        properties.setTimeoutSeconds(AiProperties.MAX_TIMEOUT_SECONDS);
        assertThat(properties.getTimeoutSeconds()).isEqualTo(40);
        assertThatThrownBy(() -> properties.setMaxOutputTokens(0))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("max output tokens");
        assertThatThrownBy(() -> properties.setMaxOutputTokens(4_001))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("max output tokens");
    }

    private static Arguments misconfiguration(String name, Consumer<AiProperties> change) {
        return arguments(named(name, change));
    }

    private static AiProperties configuredProperties() {
        AiProperties properties = new AiProperties();
        properties.setProvider("deepseek");
        properties.setApiBaseUrl(API_BASE_URL);
        properties.setApiKey(API_KEY);
        properties.setModelName(MODEL_NAME);
        properties.setTimeoutSeconds(1);
        return properties;
    }

    private static void assertProviderFailure(AiProviderResult result, String errorSummary) {
        assertThat(result.success()).isFalse();
        assertThat(result.errorSummary()).isEqualTo(errorSummary);
    }

    private static AiProviderPrompt prompt(boolean expectJson) {
        return new AiProviderPrompt(expectJson ? "QUIZ_GENERATOR" : "TEST_FEATURE", "You are a helpful tutor.",
                "Say hello in Chinese.", expectJson, List.of(), null);
    }
}
