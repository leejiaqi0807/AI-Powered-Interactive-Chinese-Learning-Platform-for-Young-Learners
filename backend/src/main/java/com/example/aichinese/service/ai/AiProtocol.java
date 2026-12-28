package com.example.aichinese.service.ai;

import static com.example.aichinese.service.ai.AiProviderResult.EMPTY_REPLY_ERROR;
import static com.example.aichinese.service.ai.AiProviderResult.FILTERED_ERROR;
import static com.example.aichinese.service.ai.AiProviderResult.PROVIDER_FAILED_ERROR;

import java.util.Map;

import org.springframework.http.HttpHeaders;

import com.example.aichinese.entity.enums.AiChatSenderRole;
import com.example.aichinese.util.AiInputSanitizer;
import com.example.aichinese.util.TextUtils;
import tools.jackson.databind.JsonNode;

import lombok.RequiredArgsConstructor;

/** Stateless request and response formats. No keys, clients or connection pools per feature. */
@RequiredArgsConstructor
abstract class AiProtocol {

    /** Room for a model's own thinking on top of {@code app.ai.max-output-tokens}, which bounds the visible answer. */
    static final int THINKING_HEADROOM_TOKENS = 4096;

    final String path;

    abstract Map<String, Object> request(AiTextTarget target, int maxTokens, AiProviderPrompt prompt, HttpHeaders headers);

    /** One message as every protocol sends it. {@code content} is its text, or the parts of one with a photo. */
    static Map<String, Object> message(String role, Object content) {
        return Map.of("role", role, "content", content);
    }

    static Map<String, Object> message(AiProviderPrompt.AiMessage turn) {
        return message(turn.role() == AiChatSenderRole.USER ? "user" : "assistant", turn.content());
    }

    final AiProviderResult parse(JsonNode response, boolean expectJson) {
        if (response == null || response.isNull()) {
            return AiProviderResult.failure("Provider returned an empty response body.");
        }
        return response.isObject() ? parseReply(response, expectJson)
                : AiProviderResult.failure(PROVIDER_FAILED_ERROR);
    }

    abstract AiProviderResult parseReply(JsonNode response, boolean expectJson);

    static Integer tokenCount(JsonNode count) {
        return count.canConvertToExactIntegral() && count.canConvertToInt() && count.intValue() >= 0
                ? count.intValue() : null;
    }

    /** Normalize protocol tags only. Spaces at the edges of adjacent text fragments can separate words. */
    static String responseTag(JsonNode node, String field) {
        return TextUtils.trimToNull(node.path(field).stringValue(null));
    }

    /**
     * Append visible text in order, skipping auxiliary blocks such as reasoning.
     * A failure summary means the caller must discard the entire reply, including any earlier messages.
     */
    static String appendTextBlocks(JsonNode content, String textType, StringBuilder text) {
        if (!content.isArray()) {
            return PROVIDER_FAILED_ERROR;
        }
        for (JsonNode block : content) {
            String type = responseTag(block, "type");
            if (type == null) {
                return PROVIDER_FAILED_ERROR;
            }
            if ("refusal".equals(type)) {
                return FILTERED_ERROR;
            }
            if (!textType.equals(type)) {
                continue;
            }
            String fragment = block.path("text").stringValue(null);
            if (fragment == null) {
                return PROVIDER_FAILED_ERROR;
            }
            text.append(fragment);
        }
        return null;
    }

    /** Mark a truncated chat reply only if something readable precedes the ellipsis. Keep complete JSON intact. */
    static AiProviderResult textResult(String text, Integer tokens, boolean cut) {
        String answer = cut ? AiInputSanitizer.sanitizeUnbounded(text) : TextUtils.trimToNull(text);
        if (answer == null) {
            return AiProviderResult.failure(EMPTY_REPLY_ERROR, tokens);
        }
        return AiProviderResult.success(cut ? answer + "…" : answer, tokens);
    }
}
