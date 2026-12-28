package com.example.aichinese.service.ai;

import static com.example.aichinese.service.ai.AiTestSupport.generate;
import static com.example.aichinese.support.StubHttpServer.respondJson;
import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.client.RestClient;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.entity.enums.AiChatSenderRole;
import com.example.aichinese.support.StubHttpServer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * {@link AnthropicMessages} against a stub of the Messages API: the request (system, turns, image, effort, fallbacks)
 * and how the reply is read. Redirects, error statuses, timeouts and missing settings are the same for every provider:
 * see {@link HttpAiProviderClientTests} and the tests of the two other protocols.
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

    @Test
    void textReplySendsMessagesRequestAndJoinsTheTextBlocks() throws Exception {
        var response = new StubHttpServer.JsonReply(TEXT_REPLY);
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, response)) {
            AiProviderResult result = generate(properties(server), prompt(false, List.of(
                    new AiProviderPrompt.AiMessage(AiChatSenderRole.ASSISTANT, "大家好！I am Xiaomei."),
                    new AiProviderPrompt.AiMessage(AiChatSenderRole.USER, "  "),
                    new AiProviderPrompt.AiMessage(AiChatSenderRole.USER, "Hi Xiaomei"),
                    new AiProviderPrompt.AiMessage(AiChatSenderRole.ASSISTANT, "Previous answer")), null));

            assertThat(result.success()).isTrue();
            assertThat(result.text()).isEqualTo("你好 (nǐ hǎo) means hello.");
            assertThat(result.tokenCount()).isEqualTo(32);

            assertThat(response.requestHeader("Authorization")).isEqualTo("Bearer " + API_KEY);
            assertThat(response.requestHeader("anthropic-version")).isEqualTo("2026-10-21");
            assertThat(response.requestHeader("anthropic-beta"))
                    .contains("server-side-fallback-2026-07-01");
            JsonNode body = JSON.readTree(response.requestBody());
            assertThat(body.path("model").stringValue(null)).isEqualTo(MODEL_NAME);
            assertThat(body.path("max_tokens").intValue())
                    .isEqualTo(64 + AiProtocol.THINKING_HEADROOM_TOKENS);
            assertThat(body.path("system").stringValue(null)).isEqualTo("Bounded beginner tutor instruction");
            assertThat(body.at("/output_config/effort").stringValue(null)).isEqualTo("low");
            assertThat(body.path("fallbacks").stringValue(null)).isEqualTo("default");
            assertThat(body.has("thinking")).isFalse();
            // A remembered conversation that opens with Xiaomei gets a user turn first; the blank turn is left out.
            assertThat(roles(body)).containsExactly("user", "assistant", "user", "assistant", "user");
            assertThat(body.at("/messages/0/content").stringValue(null))
                    .isEqualTo(AnthropicMessages.CONVERSATION_START);
            assertThat(body.at("/messages/1/content").stringValue(null)).isEqualTo("大家好！I am Xiaomei.");
            assertThat(body.at("/messages/4/content").stringValue(null)).isEqualTo("What does ni hao mean?");
        }
    }

    @Test
    void jsonReplyAsksForBareJsonAndUnwrapsACodeFence() throws Exception {
        var response = new StubHttpServer.JsonReply(reply("```json\\n{\\\"word\\\":\\\"你好\\\"}\\n```", "end_turn"));
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, response)) {
            AiProviderResult result = generate(properties(server), prompt(true));

            assertThat(result.success()).isTrue();
            assertThat(result.text()).isEqualTo("{\"word\":\"你好\"}");
            JsonNode body = JSON.readTree(response.requestBody());
            assertThat(body.path("system").stringValue(null))
                    .startsWith("Bounded beginner tutor instruction")
                    .endsWith(AnthropicMessages.JSON_INSTRUCTION);
            assertThat(roles(body)).containsExactly("user");
        }
    }

    @Test
    void handwritingPhotoIsSentAsABase64ImageBeforeTheText() throws Exception {
        byte[] photo = {(byte) 0x89, 'P', 'N', 'G', 1, 2, 3};
        var response = new StubHttpServer.JsonReply(TEXT_REPLY);
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, response)) {
            AiProviderResult result = generate(properties(server),
                    prompt(false, List.of(), new AiProviderPrompt.AiImageInput(photo, "image/png")));

            assertThat(result.success()).isTrue();
            JsonNode content = JSON.readTree(response.requestBody()).at("/messages/0/content");
            assertThat(content.at("/0/type").stringValue(null)).isEqualTo("image");
            assertThat(content.at("/0/source/type").stringValue(null)).isEqualTo("base64");
            assertThat(content.at("/0/source/media_type").stringValue(null)).isEqualTo("image/png");
            assertThat(content.at("/0/source/data").stringValue(null)).isEqualTo(Base64.getEncoder().encodeToString(photo));
            assertThat(content.at("/1/type").stringValue(null)).isEqualTo("text");
            assertThat(content.at("/1/text").stringValue(null)).isEqualTo("What does ni hao mean?");
        }
    }

    @Test
    void modelWithoutFallbacksAndBlankEffortSendNeither() throws Exception {
        var response = new StubHttpServer.JsonReply(TEXT_REPLY);
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, response)) {
            AiProperties properties = properties(server);
            properties.setModelName("claude-haiku-4-5");
            properties.setEffort(" ");

            assertThat(generate(properties, prompt(false)).success()).isTrue();

            JsonNode body = JSON.readTree(response.requestBody());
            assertThat(body.has("fallbacks")).isFalse();
            assertThat(body.has("output_config")).isFalse();
            assertThat(response.requestHeader("anthropic-beta")).isNull();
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
            AiProviderResult result = generate(properties(server), prompt(false));

            assertThat(result.success()).isTrue();
            assertThat(result.text()).isEqualTo("谢谢 means thank you.");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = { "{}", "{\"content\":[{\"type\":\"text\",\"text\":\"partial\"}]}" })
    void repliesWithoutUsageAreRejected(String body) throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> respondJson(exchange, body))) {
            assertThat(generate(properties(server), prompt(false)))
                    .isEqualTo(AiProviderResult.failure(AiProviderResult.PROVIDER_FAILED_ERROR));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = { "{\"type\":\"text\"}", "null", "{}", "{\"type\":42}",
            "{\"type\":\" \"}", "{\"type\":\"\u00a0\"}" })
    void malformedContentFailsWithoutLosingReportedUsage(String brokenBlock) throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> respondJson(exchange, """
                {"usage":{"input_tokens":3,"output_tokens":5},
                 "content":[{"type":"text","text":"partial"},%s]}
                """.formatted(brokenBlock)))) {
            assertThat(generate(properties(server), prompt(false)))
                    .isEqualTo(AiProviderResult.failure(AiProviderResult.PROVIDER_FAILED_ERROR, 8));
        }
    }

    @Test
    void aRefusalBlockDiscardsEarlierTextEvenWithoutAStopReason() throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> respondJson(exchange, """
                {"usage":{"input_tokens":3,"output_tokens":5},
                 "content":[{"type":"text","text":"partial"},{"type":"refusal"}]}
                """))) {
            assertThat(generate(properties(server), prompt(false)))
                    .isEqualTo(AiProviderResult.failure(AiProviderResult.FILTERED_ERROR, 8));
        }
    }

    @Test
    void refusalIsReportedAsFiltered() throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH,
                exchange -> respondJson(exchange, reply("", "refusal")))) {
            AiProviderResult result = generate(properties(server), prompt(false));

            assertThat(result.success()).isFalse();
            assertThat(result.errorSummary()).isEqualTo(AiProviderResult.FILTERED_ERROR);
            assertThat(result.tokenCount()).isEqualTo(15);
        }
    }

    @Test
    void truncatedReplyIsRejectedOnlyWhenItShouldBeJson() throws Exception {
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH,
                exchange -> respondJson(exchange, reply("{\\\"word\\\":\\\"你", "max_tokens")))) {
            assertThat(generate(properties(server), prompt(true)))
                    .isEqualTo(AiProviderResult.failure(AiProviderResult.INCOMPLETE_ERROR, 15));
            // A chat answer is kept, and shows that it was cut.
            assertThat(generate(properties(server), prompt(false)))
                    .isEqualTo(AiProviderResult.success("{\"word\":\"你…", 15));
        }
    }

    @Test
    void aNewKeyInThePrivateFileIsUsedOnTheNextRequest(@TempDir Path directory) throws Exception {
        Path keyFile = directory.resolve("anthropic-api-key.txt");
        List<String> sentKeys = new CopyOnWriteArrayList<>();
        try (StubHttpServer server = StubHttpServer.start(MESSAGES_PATH, exchange -> {
            sentKeys.add(exchange.getRequestHeaders().getFirst("Authorization"));
            respondJson(exchange, TEXT_REPLY);
        })) {
            AiProperties properties = properties(server);
            properties.setApiKey(null);
            properties.setApiKeyFile(keyFile);
            try (var client = new AiProviderClient(properties, RestClient.builder())) {
                for (String key : List.of("first-key\n", "second-key", "first-key")) {
                    Files.writeString(keyFile, key);
                    assertThat(client.generateText(AiTestSupport.target(properties), prompt(false)).success()).isTrue();
                }
            }

            assertThat(sentKeys).containsExactly("Bearer first-key", "Bearer second-key", "Bearer first-key");
        }
    }

    @Test
    void codeFenceIsRemovedOnlyWhenItWrapsTheWholeReply() {
        assertThat(AnthropicMessages.withoutCodeFence("\uFEFF```json\n{}\n```\u00a0")).isEqualTo("{}");
        assertThat(AnthropicMessages.withoutCodeFence("```json\n{\"a\":1}\n```")).isEqualTo("{\"a\":1}");
        assertThat(AnthropicMessages.withoutCodeFence("```\n{\"a\":1}\n```  ")).isEqualTo("{\"a\":1}");
        assertThat(AnthropicMessages.withoutCodeFence("{\"a\":\"```\"}")).isEqualTo("{\"a\":\"```\"}");
        assertThat(AnthropicMessages.withoutCodeFence("``````")).isEqualTo("``````");
        assertThat(AnthropicMessages.withoutCodeFence("Here:\n```json\n{}\n```")).isEqualTo("Here:\n```json\n{}\n```");
    }

    private static AiProperties properties(StubHttpServer server) {
        AiProperties properties = new AiProperties();
        properties.setProvider("anthropic");
        properties.setApiBaseUrl(server.baseUrl());
        properties.setApiKey(API_KEY);
        properties.setModelName(MODEL_NAME);
        properties.setMaxOutputTokens(64);
        return properties;
    }

    private static AiProviderPrompt prompt(boolean expectJson) {
        return prompt(expectJson, List.of(), null);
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
        return body.required("messages").valueStream().map(message -> message.required("role").stringValue(null)).toList();
    }
}
