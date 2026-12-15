package com.example.aichinese.service.ai;

import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.http.HttpHeaders;

import com.fasterxml.jackson.databind.JsonNode;

/** Claude Messages with an optional photo, effort level and server-side refusal fallback. */
final class AnthropicMessages extends AiProtocol {

    /** Room for adaptive thinking on top of {@code app.ai.max-output-tokens}, which bounds the visible answer. */
    static final int THINKING_HEADROOM_TOKENS = 4096;

    /** The models that accept server-side refusal fallbacks; others are sent without them. */
    private static final Set<String> FALLBACK_MODELS = Set.of(
            "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5");

    static final String JSON_INSTRUCTION =
            "Reply with one JSON object and nothing else: no Markdown code fence and no text before or after it.";

    /** Opens a conversation whose first remembered turn is the assistant's, since messages start with the user. */
    static final String CONVERSATION_START = "(Conversation start.)";

    private static final String CODE_FENCE = "```";

    AnthropicMessages() {
        super("/v1/messages");
    }

    @Override
    Map<String, Object> request(AiTextTarget target, int maxTokens, AiProviderPrompt prompt, HttpHeaders headers) {
        headers.set("anthropic-version", "2026-10-21");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", target.model());
        body.put("max_tokens", maxTokens + THINKING_HEADROOM_TOKENS);
        body.put("system", prompt.expectJson()
                ? prompt.systemInstruction() + "\n\n" + JSON_INSTRUCTION : prompt.systemInstruction());
        body.put("messages", messages(prompt));
        if (target.effort() != null) {
            body.put("output_config", Map.of("effort", target.effort()));
        }
        if (FALLBACK_MODELS.contains(target.model())) {
            headers.set("anthropic-beta", "server-side-fallback-2026-07-01");
            body.put("fallbacks", "default");
        }
        return body;
    }

    private static List<Map<String, Object>> messages(AiProviderPrompt prompt) {
        List<Map<String, Object>> turns = new ArrayList<>(prompt.messageHistory().size() + 2);
        for (var turn : prompt.messageHistory()) {
            if (turn.content() == null || turn.content().isBlank()) {
                continue;
            }
            boolean assistant = "assistant".equals(turn.role());
            if (assistant && turns.isEmpty()) {
                turns.add(Map.of("role", "user", "content", CONVERSATION_START));
            }
            turns.add(Map.of("role", assistant ? "assistant" : "user", "content", turn.content()));
        }
        var image = prompt.image();
        if (image == null) {
            turns.add(Map.of("role", "user", "content", prompt.userPrompt()));
        } else {
            var source = Map.of("type", "base64", "media_type", image.mimeType(),
                    "data", Base64.getEncoder().encodeToString(image.data()));
            turns.add(Map.of("role", "user", "content", List.of(Map.of("type", "image", "source", source),
                    Map.of("type", "text", "text", prompt.userPrompt()))));
        }
        return turns;
    }

    @Override
    AiProviderResult parseReply(JsonNode response, boolean expectJson) {
        JsonNode usage = response.path("usage");
        JsonNode input = usage.path("input_tokens");
        JsonNode output = usage.path("output_tokens");
        if (!input.isIntegralNumber() || !output.isIntegralNumber()) {
            return AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR);
        }
        Integer tokens = tokenCount(input) != null && tokenCount(output) != null
                && input.longValue() + output.longValue() <= Integer.MAX_VALUE
                ? input.intValue() + output.intValue() : null;
        String stop = response.path("stop_reason").textValue();
        if ("refusal".equals(stop)) {
            return AiProviderResult.failure(FILTERED_ERROR, tokens);
        }
        if (expectJson && ("max_tokens".equals(stop) || "model_context_window_exceeded".equals(stop))) {
            return AiProviderResult.failure(INCOMPLETE_ERROR, tokens);
        }
        JsonNode content = response.path("content");
        if (!content.isArray()) {
            return AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR, tokens);
        }
        StringBuilder text = new StringBuilder();
        for (JsonNode block : content) {
            String type = block.path("type").textValue();
            if (type == null || type.isBlank()) {
                return AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR, tokens);
            }
            if ("text".equals(type)) {
                String fragment = block.path("text").textValue();
                if (fragment == null) {
                    return AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR, tokens);
                }
                text.append(fragment);
            }
        }
        return textResult(expectJson ? withoutCodeFence(text.toString()) : text.toString(), tokens);
    }

    /** The JSON inside a reply wrapped in one Markdown code fence anyway; any other reply unchanged. */
    static String withoutCodeFence(String text) {
        String trimmed = text.strip();
        int firstLineEnd = trimmed.indexOf('\n');
        if (!trimmed.startsWith(CODE_FENCE) || !trimmed.endsWith(CODE_FENCE) || firstLineEnd < 0
                || firstLineEnd > trimmed.length() - CODE_FENCE.length()) {
            return text;
        }
        return trimmed.substring(firstLineEnd + 1, trimmed.length() - CODE_FENCE.length()).strip();
    }
}
