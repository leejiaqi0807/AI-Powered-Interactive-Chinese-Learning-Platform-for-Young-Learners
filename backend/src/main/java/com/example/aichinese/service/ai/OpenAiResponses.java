package com.example.aichinese.service.ai;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.http.HttpHeaders;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * Default AI provider client for the prototype. It calls the OpenAI Responses API
 * ({@code POST /v1/responses}) with the configured model (GPT-5.6 Luna by default),
 * as specified in the project proposal. Bounded-AI instructions are sent through the
 * {@code instructions} field, response storage for later retrieval is disabled ({@code store=false}),
 * and any provider error is converted into a controlled failure result.
 */
final class OpenAiResponses extends AiProtocol {

    private static final String ROLE_USER = "user";
    /** Low detail keeps image token usage bounded; a single handwritten character does not need more. */
    private static final String IMAGE_DETAIL = "low";

    /** GPT-5 and later and the o-series think first, and the output limit of a request counts their thinking too. */
    private static final Pattern THINKING_MODEL = Pattern.compile("(?:gpt-[5-9]|o[1-9])(?!\\d).*");

    OpenAiResponses() {
        super("/responses");
    }

    @Override
    Map<String, Object> request(AiTextTarget target, int maxTokens, AiProviderPrompt prompt, HttpHeaders headers) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", target.model());
        body.put("instructions", prompt.systemInstruction());
        body.put("input", buildInput(prompt));
        body.put("max_output_tokens", THINKING_MODEL.matcher(target.model()).matches()
                ? maxTokens + THINKING_HEADROOM_TOKENS : maxTokens);
        // Disable response retrieval storage; provider safety retention is governed separately.
        body.put("store", false);
        if (prompt.expectJson()) {
            body.put("text", Map.of("format", Map.of("type", "json_object")));
        }
        return body;
    }

    private static List<Map<String, Object>> buildInput(AiProviderPrompt prompt) {
        List<Map<String, Object>> input = new ArrayList<>(prompt.messageHistory().size() + 2);
        if (prompt.expectJson()) {
            // Responses JSON mode requires an explicit JSON instruction inside the input messages.
            input.add(Map.of("role", "developer", "content", "Return a JSON object."));
        }
        for (AiProviderPrompt.AiMessage message : prompt.messageHistory()) {
            input.add(Map.of("role", message.role(), "content", message.content()));
        }
        if (prompt.image() != null) {
            // Multimodal turn: bounded text instruction plus the learner image as a data URL.
            List<Map<String, Object>> content = List.of(
                    Map.of("type", "input_text", "text", prompt.userPrompt()),
                    Map.of("type", "input_image", "image_url", prompt.image().toDataUrl(), "detail", IMAGE_DETAIL));
            input.add(Map.of("role", ROLE_USER, "content", content));
        } else {
            input.add(Map.of("role", ROLE_USER, "content", prompt.userPrompt()));
        }
        return input;
    }

    @Override
    AiProviderResult parseReply(JsonNode response, boolean expectJson) {
        Integer tokens = tokenCount(response.path("usage").path("total_tokens"));
        boolean cut = false;
        if (response.hasNonNull("status")) {
            String status = response.path("status").textValue();
            if ("incomplete".equals(status)) {
                cut = true;
                if ("content_filter".equals(response.path("incomplete_details").path("reason").textValue())) {
                    return AiProviderResult.failure(FILTERED_ERROR, tokens);
                }
                if (expectJson) {
                    return AiProviderResult.failure(INCOMPLETE_ERROR, tokens);
                }
            } else if (!"completed".equals(status)) {
                return AiProviderResult.failure("Provider response status was not completed.", tokens);
            }
        }
        StringBuilder text = new StringBuilder();
        JsonNode output = response.path("output");
        if (!output.isArray()) {
            return AiProviderResult.failure(AiGateway.EMPTY_REPLY_ERROR, tokens);
        }
        for (JsonNode item : output) {
            String itemType = item.path("type").textValue();
            if (itemType == null || itemType.isBlank()) {
                return AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR, tokens);
            }
            if (!"message".equals(itemType)) {
                continue;
            }
            JsonNode content = item.path("content");
            if (!content.isArray()) {
                return AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR, tokens);
            }
            for (JsonNode part : content) {
                String type = part.path("type").textValue();
                if (type == null || type.isBlank()) {
                    return AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR, tokens);
                }
                if ("refusal".equals(type)) {
                    return AiProviderResult.failure(FILTERED_ERROR, tokens);
                }
                if ("output_text".equals(type)) {
                    String fragment = part.path("text").textValue();
                    if (fragment == null) {
                        return AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR, tokens);
                    }
                    text.append(fragment);
                }
            }
        }
        return cut ? cutTextResult(text.toString(), tokens) : textResult(text.toString(), tokens);
    }
}
