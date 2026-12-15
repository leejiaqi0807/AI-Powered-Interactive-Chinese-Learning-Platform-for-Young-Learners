package com.example.aichinese.service.ai;

import static com.example.aichinese.support.StubHttpServer.requestBody;
import static com.example.aichinese.support.StubHttpServer.respond;
import static com.example.aichinese.support.StubHttpServer.respondJson;
import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.web.client.RestTemplateBuilder;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.support.StubHttpServer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;

/**
 * {@link AnthropicMessages} against a stub of the Messages API: the request (system, turns,
 * image, effort, fallbacks), how the reply is read, and the never-throw failure contract shared with the other
 * provider clients.
 */
class AnthropicAiProviderClientTests {

    private static final String MESSAGES_PATH = "/v1/messages";
    private static final String API_KEY = "test-anthropic-key";
    private static final String MODEL_NAME = "claude-opus-5-5";
    private static final ObjectMapper JSON = new ObjectMapper();

    private static final String TEXT_REPLY = """
            {"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5-5",
             "content":[{"type":"thinking","thinking":"","signature":"sig"},
                        {"type":"text","text":"你好 (nǐ hǎo) "},{"type":"text","text":"means hello."}],
             "stop_reason":"end_turn","stop_sequence":null,
             "usage":{"input_tokens":20,"output_tokens":12}}
            """;

    private final List<AiProviderClient> clients = new ArrayList<>();

    @AfterEach
    void closeClients() {
        clients.forEach(AiProviderClient::close);
    }

    @Test
    void textReplySendsMessagesRequestAndJoinsTheTextBlocks() throws Exception {
        AtomicReference<String> sentBody = new AtomicReference<>();
        AtomicReference<HttpExchange> request = new AtomicReference<>();
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            request.set(exchange);
            sentBody.set(requestBody(exchange));
            respondJson(exchange, TEXT_REPLY);
        })) {
            AiProviderResult result = generate(properties(server), prompt(false, List.of(
                    new AiProviderPrompt.AiMessage("assistant", "大家好！I am Xiaomei."),
                    new AiProviderPrompt.AiMessage("user", "  "),
                    new AiProviderPrompt.AiMessage("user", "Hi Xiaomei"),
                    new AiProviderPrompt.AiMessage("assistant", "Previous answer")), null));

            assertThat(result.success()).isTrue();
            assertThat(result.text()).isEqualTo("你好 (nǐ hǎo) means hello.");
            assertThat(result.tokenCount()).isEqualTo(32);

            assertThat(request.get().getRequestHeaders().getFirst("Authorization")).isEqualTo("Bearer " + API_KEY);
            assertThat(request.get().getRequestHeaders().getFirst("anthropic-version")).isEqualTo("2026-10-21");
            assertThat(request.get().getRequestHeaders().getFirst("anthropic-beta"))
                    .contains("server-side-fallback-2026-07-01");
            JsonNode body = JSON.readTree(sentBody.get());
            assertThat(body.path("model").textValue()).isEqualTo(MODEL_NAME);
            assertThat(body.path("max_tokens").intValue())
                    .isEqualTo(64 + AnthropicMessages.THINKING_HEADROOM_TOKENS);
            assertThat(body.path("system").textValue()).isEqualTo("Bounded beginner tutor instruction");
            assertThat(body.at("/output_config/effort").textValue()).isEqualTo("low");
            assertThat(body.path("fallbacks").textValue()).isEqualTo("default");
            assertThat(body.has("thinking")).isFalse();
            // A remembered conversation that opens with Xiaomei gets a user turn first; the blank turn is left out.
            assertThat(roles(body)).containsExactly("user", "assistant", "user", "assistant", "user");
            assertThat(body.at("/messages/0/content").textValue())
                    .isEqualTo(AnthropicMessages.CONVERSATION_START);
            assertThat(body.at("/messages/1/content").textValue()).isEqualTo("大家好！I am Xiaomei.");
            assertThat(body.at("/messages/4/content").textValue()).isEqualTo("What does ni hao mean?");
        }
    }

    @Test
    void jsonReplyAsksForBareJsonAndUnwrapsACodeFence() throws Exception {
        AtomicReference<String> sentBody = new AtomicReference<>();
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            sentBody.set(requestBody(exchange));
            respondJson(exchange, reply("```json\\n{\\\"word\\\":\\\"你好\\\"}\\n```", "end_turn"));
        })) {
            AiProviderResult result = generate(properties(server), prompt(true, List.of(), null));

            assertThat(result.success()).isTrue();
            assertThat(result.text()).isEqualTo("{\"word\":\"你好\"}");
            JsonNode body = JSON.readTree(sentBody.get());
            assertThat(body.path("system").textValue())
                    .startsWith("Bounded beginner tutor instruction")
                    .endsWith(AnthropicMessages.JSON_INSTRUCTION);
            assertThat(roles(body)).containsExactly("user");
        }
    }

    @Test
    void handwritingPhotoIsSentAsABase64ImageBeforeTheText() throws Exception {
        byte[] photo = {(byte) 0x89, 'P', 'N', 'G', 1, 2, 3};
        AtomicReference<String> sentBody = new AtomicReference<>();
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            sentBody.set(requestBody(exchange));
            respondJson(exchange, TEXT_REPLY);
        })) {
            AiProviderResult result = generate(properties(server),
                    prompt(false, List.of(), new AiProviderPrompt.AiImageInput(photo, "image/png")));

            assertThat(result.success()).isTrue();
            JsonNode content = JSON.readTree(sentBody.get()).at("/messages/0/content");
            assertThat(content.at("/0/type").textValue()).isEqualTo("image");
            assertThat(content.at("/0/source/type").textValue()).isEqualTo("base64");
            assertThat(content.at("/0/source/media_type").textValue()).isEqualTo("image/png");
            assertThat(content.at("/0/source/data").textValue()).isEqualTo(Base64.getEncoder().encodeToString(photo));
            assertThat(content.at("/1/type").textValue()).isEqualTo("text");
            assertThat(content.at("/1/text").textValue()).isEqualTo("What does ni hao mean?");
        }
    }

    @Test
    void modelWithoutFallbacksAndBlankEffortSendNeither() throws Exception {
        AtomicReference<String> sentBody = new AtomicReference<>();
        AtomicReference<String> betaHeader = new AtomicReference<>();
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            betaHeader.set(exchange.getRequestHeaders().getFirst("anthropic-beta"));
            sentBody.set(requestBody(exchange));
            respondJson(exchange, TEXT_REPLY);
        })) {
            AiProperties properties = properties(server);
            properties.setModelName("claude-haiku-4-5");
            properties.setEffort(" ");

            assertThat(generate(properties, prompt(false, List.of(), null)).success()).isTrue();

            JsonNode body = JSON.readTree(sentBody.get());
            assertThat(body.has("fallbacks")).isFalse();
            assertThat(body.has("output_config")).isFalse();
            assertThat(String.valueOf(betaHeader.get())).doesNotContain("server-side-fallback");
        }
    }

    @Test
    void fallbackBlockIsSkippedAndTheServedAnswerReturned() throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> respondJson(exchange, """
                {"id":"msg_2","type":"message","role":"assistant","model":"claude-opus-4-8",
                 "content":[{"type":"fallback","from":{"model":"claude-opus-5-5"},"to":{"model":"claude-opus-4-8"}},
                            {"type":"text","text":"谢谢 means thank you."}],
                 "stop_reason":"end_turn","usage":{"input_tokens":5,"output_tokens":5}}
                """))) {
            AiProviderResult result = generate(properties(server), prompt(false, List.of(), null));

            assertThat(result.success()).isTrue();
            assertThat(result.text()).isEqualTo("谢谢 means thank you.");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = { "{}", "{\"content\":[{\"type\":\"text\",\"text\":\"partial\"}]}",
            "{\"usage\":{\"input_tokens\":3,\"output_tokens\":5},\"content\":[{\"type\":\"text\"}]}" })
    void malformedRepliesDoNotReturnPartialText(String body) throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> respondJson(exchange, body))) {
            assertThat(generate(properties(server), prompt(false, List.of(), null)))
                    .isEqualTo(AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR));
        }
    }

    @Test
    void refusalIsReportedAsFiltered() throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH,
                exchange -> respondJson(exchange, reply("", "refusal")))) {
            AiProviderResult result = generate(properties(server), prompt(false, List.of(), null));

            assertThat(result.success()).isFalse();
            assertThat(result.errorSummary()).isEqualTo(AiProtocol.FILTERED_ERROR);
            assertThat(result.tokenCount()).isEqualTo(15);
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void truncatedReplyIsRejectedOnlyWhenItShouldBeJson(boolean expectJson) throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH,
                exchange -> respondJson(exchange, reply("{\\\"word\\\":\\\"你", "max_tokens")))) {
            AiProviderResult result = generate(properties(server), prompt(expectJson, List.of(), null));

            if (expectJson) {
                assertThat(result.success()).isFalse();
                assertThat(result.errorSummary()).isEqualTo(AiProtocol.INCOMPLETE_ERROR);
            } else {
                assertThat(result.success()).isTrue();
                assertThat(result.text()).isEqualTo("{\"word\":\"你");
            }
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 401, 429, 500, 529})
    void apiErrorBecomesAFailureWithItsStatusOnly(int status) throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> respond(exchange, status, """
                {"type":"error","error":{"type":"some_error","message":"echo test-anthropic-key"}}
                """))) {
            AiProviderResult result = generate(properties(server), prompt(false, List.of(), null));

            assertThat(result.success()).isFalse();
            assertThat(result.errorSummary()).isEqualTo("Provider answered with HTTP " + status + ".");
        }
    }

    @Test
    void redirectIsNotFollowedSoTheKeyStaysWithTheConfiguredHost() throws Exception {
        AtomicBoolean redirectTargetCalled = new AtomicBoolean();
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            if (exchange.getRequestURI().getPath().endsWith("/elsewhere")) {
                redirectTargetCalled.set(true);
                respondJson(exchange, TEXT_REPLY);
                return;
            }
            requestBody(exchange);
            exchange.getResponseHeaders().set("Location", MESSAGES_PATH + "/elsewhere");
            respond(exchange, 307, null);
        })) {
            AiProviderResult result = generate(properties(server), prompt(false, List.of(), null));

            assertThat(result.success()).isFalse();
            assertThat(result.errorSummary()).isEqualTo("Provider answered with HTTP 307.");
            assertThat(redirectTargetCalled).isFalse();
        }
    }

    @Test
    void missingKeyFailsWithoutCallingTheProvider() throws Exception {
        AtomicBoolean called = new AtomicBoolean();
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            called.set(true);
            respondJson(exchange, TEXT_REPLY);
        })) {
            AiProperties properties = properties(server);
            properties.setApiKey(null);

            AiProviderResult result = generate(properties, prompt(false, List.of(), null));

            assertThat(result.success()).isFalse();
            assertThat(result.errorSummary()).isEqualTo("AI provider is not configured.");
            assertThat(called).isFalse();
        }
    }

    @Test
    void aNewKeyInThePrivateFileIsUsedOnTheNextRequest(@TempDir Path directory) throws Exception {
        Path keyFile = directory.resolve("anthropic-api-key.txt");
        List<String> sentKeys = new ArrayList<>();
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            synchronized (sentKeys) {
                sentKeys.add(exchange.getRequestHeaders().getFirst("Authorization"));
            }
            respondJson(exchange, TEXT_REPLY);
        })) {
            AiProperties properties = properties(server);
            properties.setApiKey(null);
            properties.setApiKeyFile(keyFile);
            AiProviderClient client = client(properties);

            Files.writeString(keyFile, "first-key\n");
            assertThat(client.generateText(AiTestSupport.target(properties), prompt(false, List.of(), null)).success()).isTrue();
            Files.writeString(keyFile, "second-key");
            assertThat(client.generateText(AiTestSupport.target(properties), prompt(false, List.of(), null)).success()).isTrue();
            Files.writeString(keyFile, "first-key");
            assertThat(client.generateText(AiTestSupport.target(properties), prompt(false, List.of(), null)).success()).isTrue();

            assertThat(sentKeys).containsExactly("Bearer first-key", "Bearer second-key", "Bearer first-key");
        }
    }

    @Test
    @Timeout(value = 10, unit = TimeUnit.SECONDS)
    void slowProviderTimesOutWithAControlledFailure() throws Exception {
        CountDownLatch hang = new CountDownLatch(1);
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            try {
                hang.await(10, TimeUnit.SECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        })) {
            AiProperties properties = properties(server);
            properties.setTimeoutSeconds(1);
            long started = System.nanoTime();

            AiProviderResult result = generate(properties, prompt(false, List.of(), null));

            long elapsedMillis = (System.nanoTime() - started) / 1_000_000L;
            assertThat(result.success()).isFalse();
            assertThat(result.errorSummary()).isEqualTo(AiGateway.PROVIDER_FAILED_ERROR);
            assertThat(elapsedMillis).isBetween(900L, 5_000L);
        } finally {
            hang.countDown();
        }
    }

    @Test
    void codeFenceIsRemovedOnlyWhenItWrapsTheWholeReply() {
        assertThat(AnthropicMessages.withoutCodeFence("```json\n{\"a\":1}\n```")).isEqualTo("{\"a\":1}");
        assertThat(AnthropicMessages.withoutCodeFence("```\n{\"a\":1}\n```  ")).isEqualTo("{\"a\":1}");
        assertThat(AnthropicMessages.withoutCodeFence("{\"a\":\"```\"}")).isEqualTo("{\"a\":\"```\"}");
        assertThat(AnthropicMessages.withoutCodeFence("``````")).isEqualTo("``````");
        assertThat(AnthropicMessages.withoutCodeFence("Here:\n```json\n{}\n```")).isEqualTo("Here:\n```json\n{}\n```");
    }

    private AiProviderClient client(AiProperties properties) {
        AiProviderClient client = new AiProviderClient(properties, new RestTemplateBuilder());
        clients.add(client);
        return client;
    }

    private AiProviderResult generate(AiProperties properties, AiProviderPrompt prompt) {
        return client(properties).generateText(AiTestSupport.target(properties), prompt);
    }

    private static AiProperties properties(StubHttpServer server) {
        AiProperties properties = new AiProperties();
        properties.setProvider("anthropic");
        properties.setApiBaseUrl(server.baseUrl());
        properties.setApiKey(API_KEY);
        properties.setModelName(MODEL_NAME);
        properties.setTimeoutSeconds(5);
        properties.setMaxOutputTokens(64);
        return properties;
    }

    private static AiProviderPrompt prompt(
            boolean expectJson, List<AiProviderPrompt.AiMessage> history, AiProviderPrompt.AiImageInput image) {
        return new AiProviderPrompt(
                "CHAT_TUTOR", "Bounded beginner tutor instruction", "What does ni hao mean?", expectJson, history, image);
    }

    /** A Messages API reply with one text block; {@code escapedText} is already JSON-escaped. */
    private static String reply(String escapedText, String stopReason) {
        return """
                {"id":"msg_3","type":"message","role":"assistant","model":"claude-opus-5-5",
                 "content":[{"type":"text","text":"%s"}],"stop_reason":"%s",
                 "usage":{"input_tokens":10,"output_tokens":5}}
                """.formatted(escapedText, stopReason);
    }

    private static List<String> roles(JsonNode body) {
        List<String> roles = new ArrayList<>();
        body.path("messages").forEach(message -> roles.add(message.path("role").textValue()));
        return roles;
    }
}
