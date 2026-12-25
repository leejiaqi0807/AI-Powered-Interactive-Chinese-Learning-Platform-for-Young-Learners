package com.example.aichinese.service.ai;

import static com.example.aichinese.service.ai.AiProviderResult.FILTERED_ERROR;
import static com.example.aichinese.service.ai.AiProviderResult.INCOMPLETE_ERROR;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpHeaders;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * The Chat Completions client ({@code POST /chat/completions}) of the alternative providers ({@code deepseek},
 * {@code openai-compatible}): text only, the instructions sent as the first, {@code system} message.
 */
final class ChatCompletions extends AiProtocol {

    ChatCompletions() {
        super("/chat/completions");
    }

    @Override
    Map<String, Object> request(AiTextTarget target, int maxTokens, AiProviderPrompt prompt, HttpHeaders headers) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", target.model());
        body.put("messages", buildMessages(prompt));
        body.put("max_tokens", maxTokens);
        body.put("temperature", 0.7);
        if (prompt.expectJson()) {
            body.put("response_format", Map.of("type", "json_object"));
        }
        return body;
    }

    private static List<Map<String, Object>> buildMessages(AiProviderPrompt prompt) {
        List<Map<String, Object>> messages = new ArrayList<>(prompt.messageHistory().size() + 2);
        messages.add(message("system", prompt.systemInstruction()));
        for (AiProviderPrompt.AiMessage message : prompt.messageHistory()) {
            messages.add(message(message.role(), message.content()));
        }
        messages.add(message("user", prompt.userPrompt()));
        return messages;
    }

    private static Map<String, Object> message(String role, String content) {
        return Map.of("role", role, "content", content);
    }

    @Override
    AiProviderResult parseReply(JsonNode response, boolean expectJson) {
        Integer tokens = tokenCount(response.path("usage").path("total_tokens"));
        JsonNode choices = response.path("choices");
        if (!choices.isArray() || choices.isEmpty()) {
            return AiProviderResult.failure("Provider response did not contain any choices.", tokens);
        }
        JsonNode first = choices.get(0);
        if (!first.isObject()) {
            return AiProviderResult.failure("Provider response choice format was invalid.", tokens);
        }
        String finish = responseTag(first, "finish_reason");
        if ("content_filter".equals(finish)) {
            return AiProviderResult.failure(FILTERED_ERROR, tokens);
        }
        boolean cut = "length".equals(finish);
        if (cut && expectJson) {
            return AiProviderResult.failure(INCOMPLETE_ERROR, tokens);
        }
        JsonNode message = first.path("message");
        if (!message.isObject()) {
            return AiProviderResult.failure("Provider response message format was invalid.", tokens);
        }
        String refusal = message.path("refusal").textValue();
        if (refusal != null && !refusal.isBlank()) {
            return AiProviderResult.failure(FILTERED_ERROR, tokens);
        }
        String text = message.path("content").textValue();
        return textResult(text, tokens, cut);
    }
}
