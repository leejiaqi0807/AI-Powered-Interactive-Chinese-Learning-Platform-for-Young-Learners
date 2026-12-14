package com.example.aichinese.service.ai;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.RequestOptions;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.BetaBase64ImageSource;
import com.anthropic.models.beta.messages.BetaContentBlockParam;
import com.anthropic.models.beta.messages.BetaFallbacksParam;
import com.anthropic.models.beta.messages.BetaMessage;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.BetaTextBlock;
import com.anthropic.models.beta.messages.BetaUsage;
import com.anthropic.models.beta.messages.MessageCreateParams;
import com.example.aichinese.config.AiProperties;

/**
 * Claude through Anthropic's Messages API, using the official Anthropic Java SDK ({@code AI_PROVIDER=anthropic}).
 * The feature instructions go in {@code system}; earlier turns as user/assistant messages; a handwriting photo as an
 * image block before the learner's words. Like the other clients it never throws: a misconfiguration, an API error,
 * the deadline or a refusal is a failure result with a safe summary for the usage log.
 *
 * <p>Thinking is adaptive (on by default on current Claude models) and its depth follows the feature's effort.
 * Thinking tokens count toward {@code max_tokens}, so the request allows {@link #THINKING_HEADROOM_TOKENS} on top of
 * the configured answer length. On models that support it, a declined request is retried server-side on Anthropic's
 * recommended fallback model ({@code fallbacks: "default"}).</p>
 */
public class AnthropicAiProviderClient implements AiProviderClient {

    /** Room for adaptive thinking on top of {@code app.ai.max-output-tokens}, which bounds the visible answer. */
    static final int THINKING_HEADROOM_TOKENS = 4096;

    /** The models that accept server-side refusal fallbacks; others are sent without them. */
    private static final Set<String> FALLBACK_MODELS = Set.of(
            "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5");

    static final String JSON_INSTRUCTION =
            "Reply with one JSON object and nothing else: no Markdown code fence and no text before or after it.";

    /** Opens a conversation whose first remembered turn is the assistant's, since messages start with the user. */
    static final String CONVERSATION_START = "(Conversation start.)";

    /** The most SDK clients kept: one per feature with its own key, plus room for keys being replaced. */
    private static final int MAX_CLIENTS = 16;

    private static final String ROLE_ASSISTANT = "assistant";
    private static final String CODE_FENCE = "```";
    /** Never follow a redirect, so the API key cannot be forwarded to another host. */
    private static final RequestOptions NO_REDIRECTS = RequestOptions.builder().followRedirects(false).build();

    private final Logger log = LoggerFactory.getLogger(getClass());
    private final AiProperties aiProperties;
    private final Duration deadline;
    private final ExecutorService callExecutor = Executors.newThreadPerTaskExecutor(
            Thread.ofVirtual().name("ai-anthropic-call-", 0).factory());
    /**
     * The SDK clients per (base URL, API key), least recently used first: features may use different keys, and a new
     * key (saved on the admin page or in the private key file) gets a client of its own. Bounded; the oldest is closed.
     */
    private final Map<ClientKey, AnthropicClient> clients = new LinkedHashMap<>(16, 0.75f, true);

    private record ClientKey(String baseUrl, String apiKey) {
        @Override
        public String toString() {
            return "ClientKey";
        }
    }

    public AnthropicAiProviderClient(AiProperties aiProperties) {
        this.aiProperties = aiProperties;
        this.deadline = Duration.ofSeconds(aiProperties.getTimeoutSeconds());
    }

    /** Called by {@link RoutingAiProviderClient}, the bean that owns this client. */
    synchronized void close() {
        callExecutor.shutdownNow();
        clients.values().forEach(AnthropicClient::close);
        clients.clear();
    }

    @Override
    public AiProviderResult generateText(AiTextTarget target, AiProviderPrompt prompt) {
        if (target == null || !target.complete()) {
            return AiProviderResult.failure(AiProviderCalls.NOT_CONFIGURED_ERROR);
        }

        try {
            AnthropicClient sdk = client(target.baseUrl(), target.apiKey());
            MessageCreateParams params = buildParams(target.model(), target.effort(), prompt);
            BetaMessage message = AiProviderCalls.within(callExecutor, deadline,
                    () -> sdk.beta().messages().create(params, NO_REDIRECTS));
            return parseResponse(message, prompt);
        } catch (RuntimeException ex) {
            return AiProviderCalls.failure(log, prompt, ex, failureSummary(ex));
        }
    }

    /**
     * The SDK client for {@code apiKey}: no retries (the deadline leaves no room for them) and the AI timeout per
     * request. Never built from the environment, so only the configured key is ever sent. Past
     * {@value #MAX_CLIENTS} keys the least recently used client is closed. A client is deliberately not closed when an
     * admin replaces its key: the same (base URL, key) pair may still serve other features, so only eviction closes it.
     */
    synchronized AnthropicClient client(String baseUrl, String apiKey) {
        ClientKey clientKey = new ClientKey(baseUrl, apiKey);
        AnthropicClient cached = clients.get(clientKey);
        if (cached != null) {
            return cached;
        }
        AnthropicClient built = AnthropicOkHttpClient.builder()
                .baseUrl(baseUrl)
                .apiKey(apiKey)
                .timeout(deadline)
                .maxRetries(0)
                .build();
        clients.put(clientKey, built);
        if (clients.size() > MAX_CLIENTS) {
            var eldest = clients.entrySet().iterator().next();
            eldest.getValue().close();
            clients.remove(eldest.getKey());
        }
        return built;
    }

    synchronized int cachedClients() {
        return clients.size();
    }

    MessageCreateParams buildParams(String modelName, String effort, AiProviderPrompt prompt) {
        String system = prompt.expectJson()
                ? prompt.systemInstruction() + "\n\n" + JSON_INSTRUCTION
                : prompt.systemInstruction();
        MessageCreateParams.Builder params = MessageCreateParams.builder()
                .model(modelName)
                .maxTokens((long) aiProperties.getMaxOutputTokens() + THINKING_HEADROOM_TOKENS)
                .system(system);
        addHistory(params, prompt.messageHistory());
        if (prompt.image() != null) {
            // Claude reads an image best when it comes before the words about it.
            params.addUserMessageOfContentBlockParams(List.of(
                    BetaContentBlockParam.ofImage(BetaBase64ImageSource.builder()
                            .data(Base64.getEncoder().encodeToString(prompt.image().data()))
                            .mediaType(BetaBase64ImageSource.MediaType.of(prompt.image().mimeType()))
                            .build()),
                    BetaContentBlockParam.ofText(prompt.userPrompt())));
        } else {
            params.addUserMessage(prompt.userPrompt());
        }
        if (effort != null) {
            params.outputConfig(BetaOutputConfig.builder().effort(BetaOutputConfig.Effort.of(effort)).build());
        }
        if (FALLBACK_MODELS.contains(modelName)) {
            params.addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01).fallbacks(BetaFallbacksParam.ofDefault());
        }
        return params.build();
    }

    /**
     * Earlier turns as user and assistant messages. Blank turns are left out (the API refuses empty text), and a
     * conversation remembered from an assistant turn first gets a short user turn before it.
     */
    private static void addHistory(MessageCreateParams.Builder params, List<AiProviderPrompt.AiMessage> history) {
        List<AiProviderPrompt.AiMessage> turns = new ArrayList<>(history.size());
        for (AiProviderPrompt.AiMessage turn : history) {
            if (turn.content() != null && !turn.content().isBlank()) {
                turns.add(turn);
            }
        }
        if (!turns.isEmpty() && ROLE_ASSISTANT.equals(turns.getFirst().role())) {
            params.addUserMessage(CONVERSATION_START);
        }
        for (AiProviderPrompt.AiMessage turn : turns) {
            if (ROLE_ASSISTANT.equals(turn.role())) {
                params.addAssistantMessage(turn.content());
            } else {
                params.addUserMessage(turn.content());
            }
        }
    }

    static AiProviderResult parseResponse(BetaMessage message, AiProviderPrompt prompt) {
        Integer tokens = tokenCount(message.usage());
        BetaStopReason stopReason = message.stopReason().orElse(null);
        if (BetaStopReason.REFUSAL.equals(stopReason)) {
            return AiProviderResult.failure(AiProviderCalls.FILTERED_ERROR, tokens);
        }
        boolean truncated = BetaStopReason.MAX_TOKENS.equals(stopReason)
                || BetaStopReason.MODEL_CONTEXT_WINDOW_EXCEEDED.equals(stopReason);
        // A truncated JSON document cannot be parsed safely, so incomplete JSON output is rejected.
        if (truncated && prompt.expectJson()) {
            return AiProviderResult.failure(AiProviderCalls.INCOMPLETE_ERROR, tokens);
        }
        // Thinking and fallback blocks carry no answer text; a non-streamed fallback omits the declined attempt.
        String text = message.content().stream()
                .flatMap(block -> block.text().stream())
                .map(BetaTextBlock::text)
                .collect(Collectors.joining());
        return AiProviderCalls.textResult(prompt.expectJson() ? withoutCodeFence(text) : text, tokens);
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

    /** Input plus output tokens, when the sum fits the usage log. */
    private static Integer tokenCount(BetaUsage usage) {
        long total = usage.inputTokens() + usage.outputTokens();
        return total >= 0 && total <= Integer.MAX_VALUE ? (int) total : null;
    }

    /**
     * The usage-log summary of a failed call: the HTTP status Anthropic answered with, otherwise
     * {@link AiGateway#PROVIDER_FAILED_ERROR}.
     */
    private static String failureSummary(RuntimeException failure) {
        return failure instanceof AnthropicServiceException response
                ? AiProviderCalls.httpStatusSummary(response.statusCode())
                : AiGateway.PROVIDER_FAILED_ERROR;
    }
}
