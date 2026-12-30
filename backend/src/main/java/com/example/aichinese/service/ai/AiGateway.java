package com.example.aichinese.service.ai;

import static com.example.aichinese.service.ai.AiExecutionResult.UNAVAILABLE_MESSAGE;
import static com.example.aichinese.service.ai.AiProviderResult.EMPTY_REPLY_ERROR;
import static com.example.aichinese.service.ai.AiProviderResult.FILTERED_ERROR;
import static com.example.aichinese.service.ai.AiProviderResult.INCOMPLETE_ERROR;
import static com.example.aichinese.service.ai.AiProviderResult.PROVIDER_FAILED_ERROR;
import static com.example.aichinese.service.ai.AiProviderResult.STOPPED_ERROR;
import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.function.Supplier;

import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.service.account.PrivacyLedger;
import com.example.aichinese.service.account.PrivacyLedger.Purpose;
import com.example.aichinese.dto.DtoNormalization;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiChatSenderRole;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.service.ContentSafetyService;
import com.example.aichinese.service.FileStorageService.PracticeUpload;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * The one path every AI request takes, whatever the feature: the feature's effective provider settings
 * ({@link AiAvailabilityService}, read per request so an admin's change applies to the next one), the admin word filter and AI
 * safety check on the student's words ({@link ContentSafetyService}), the per-user quota, the provider call, and one
 * AI-usage log row for the outcome. Text and image features also validate and screen the generated response.
 *
 * <p>Availability and request text are checked before reserving quota. The usage log stores prompt and reply lengths
 * ({@link AiLogService}).</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class AiGateway {

    static final String BLOCKED_INPUT_MESSAGE =
            "This request was not sent to the AI helper because it may contain unsafe content. "
                    + "Please keep AI requests to Mandarin learning.";

    /** The platform's own check or the provider's rules held this answer back. Other questions are still answered. */
    static final String BLOCKED_OUTPUT_MESSAGE =
            "The AI reply was withheld by the safety check. Please rephrase your Mandarin-learning question.";

    /** The provider answered, but not with something to show. It is working, so trying again at once is worth it. */
    private static final String INCOMPLETE_ANSWER_MESSAGE = "The AI answer came back incomplete. Please try again.";

    static final String BLOCKED_INPUT_LOG = "Blocked by the AI safety check before the provider call.";

    static final String BLOCKED_OUTPUT_LOG = "AI reply withheld by the AI safety check.";

    private static final String QUOTA_EXCEEDED_ERROR = "The user reached their own AI request limit.";
    private static final String INVALID_JSON_ERROR = "Provider response was not valid JSON.";
    private static final String INCOMPLETE_JSON_ERROR = "Provider response was missing the fields the feature needs.";

    boolean permittedDestination(AiRoute route) {
        return AiProperties.ANTHROPIC.equals(route.provider())
                && AiProperties.defaultApiBaseUrl(AiProperties.ANTHROPIC).equals(route.text().baseUrl());
    }

    private final PrivacyLedger privacy;
    private final AiAvailabilityService availabilityService;
    private final ContentSafetyService safetyGuard;
    private final AiUsageLimiter usageLimiter;
    private final AiProviderClient providerClient;
    private final TencentPronunciationClient pronunciationClient;
    private final AiLogService aiLogService;

    /** The decoder builds the feature's result once, without side effects. Null means an incomplete reply. */
    public record AiCall<T>(
            User user,
            String sessionId,
            AiFeatureKey feature,
            String language,
            String userPrompt,
            boolean expectsJson,
            BiFunction<String, Map<String, Object>, T> decode,
            List<AiProviderPrompt.AiMessage> history,
            AiProviderPrompt.AiImageInput image) {

        public static <T> AiCall<T> json(
                User user, String sessionId, AiFeatureKey feature, String language, String userPrompt,
                Function<Map<String, Object>, T> decode) {
            return new AiCall<>(user, sessionId, feature, language, userPrompt, true,
                    (text, json) -> decode.apply(json), List.of(), null);
        }

        public static AiCall<String> text(User user, String sessionId, AiFeatureKey feature, String language, String userPrompt) {
            return new AiCall<>(user, sessionId, feature, language, userPrompt, false,
                    (text, json) -> text, List.of(), null);
        }

        public AiCall<T> withHistory(List<AiProviderPrompt.AiMessage> turns) {
            return new AiCall<>(user, sessionId, feature, language, userPrompt, expectsJson, decode, turns, image);
        }

        public AiCall<T> withImage(AiProviderPrompt.AiImageInput photo) {
            return new AiCall<>(user, sessionId, feature, language, userPrompt, expectsJson, decode, history, photo);
        }

        @Override
        public String toString() {
            return "AiCall[feature=" + feature + ", expectsJson=" + expectsJson + "]";
        }
    }

    /**
     * Some valid provider replies mean the task failed (for example, a photo needs retaking). The feature
     * supplies a fixed, content-free message for that outcome, or null for success. Check it after screening
     * and before writing the single usage row, so the learner and the admin see the same result.
     */
    interface FeatureOutcome {
        String failureMessage();
    }

    /** Provider failures are returned; quota exhaustion (429) and an ended account/session (401) are rejected. */
    public <T> AiExecutionResult<T> execute(AiCall<T> call) {
        if (!privacy.allows(call.user().getId(), call.image() == null ? Purpose.TEXT : Purpose.IMAGE)) {
            return AiExecutionResult.unavailable();
        }
        AiRoute route = availabilityService.resolve(AiFeature.of(call.feature(), call.image() != null));
        Usage usage = new Usage(call.user(), call.sessionId(), call.feature(), call.language(), route.provider(),
                route.model(), contentLength(call.userPrompt()));
        if (!route.available()) {
            return unavailable(usage, route);
        }
        // Admin word filter / AI safety check: unsafe student words never reach the provider or the quota.
        // This revision of the notice names Claude, not an arbitrary proxy or replacement provider.
        if (!permittedDestination(route)) {
            return AiExecutionResult.unavailable();
        }
        if (safetyGuard.blocksAiRequest(call.userPrompt())) {
            return failed(usage, null, BLOCKED_INPUT_MESSAGE, BLOCKED_INPUT_LOG);
        }
        // An unsafe earlier turn (spoken in a live call, or from before the check was switched on) is left out, or it
        // would block every later message of its chat. An answer follows the rule it was shown under.
        List<AiProviderPrompt.AiMessage> history = call.history().stream()
                .filter(turn -> turn.role() == AiChatSenderRole.ASSISTANT
                        ? !safetyGuard.blocksAiReply(turn.content())
                        : !safetyGuard.blocksAiRequest(turn.content()))
                .toList();

        AiProviderPrompt prompt = AiPromptBuilder.buildPrompt(
                call.feature(), call.language(), call.userPrompt(), call.expectsJson(), history, call.image());
        if (Thread.currentThread().isInterrupted()) {
            return failed(usage, null, UNAVAILABLE_MESSAGE, STOPPED_ERROR);
        }
        reserveQuota(usage);

        AiProviderResult result = providerClient.generateText(call.user().getId(), route.text(), prompt);
        // A closed stream interrupts its worker. Screening and logging the outcome may still need a database connection.
        return withInterruptSetAside(() -> finish(call, usage, result));
    }

    /** Checks and screens the reply the provider returned, and logs the outcome. */
    private <T> AiExecutionResult<T> finish(AiCall<T> call, Usage usage, AiProviderResult result) {
        if (!result.success()) {
            String userMessage = switch (result.errorSummary()) {
                case FILTERED_ERROR -> BLOCKED_OUTPUT_MESSAGE;
                case INCOMPLETE_ERROR, EMPTY_REPLY_ERROR -> INCOMPLETE_ANSWER_MESSAGE;
                default -> UNAVAILABLE_MESSAGE;
            };
            return failed(usage, result.tokenCount(), userMessage, result.errorSummary());
        }
        // Screen the sanitised text (control tokens and invisible characters removed) without truncating tail content,
        // so words reassembled by AiInputSanitizer cannot slip past safety screening.
        String rawText = result.text();
        // SSE deltas and the final answer must agree on line breaks, even at a chunk boundary.
        String sanitizedReply = DtoNormalization.sanitizeMultiline(rawText);
        if (sanitizedReply == null) {
            return failed(usage, result.tokenCount(), INCOMPLETE_ANSWER_MESSAGE, EMPTY_REPLY_ERROR);
        }

        Map<String, Object> json = call.expectsJson() ? AiJson.parse(rawText) : Map.of();
        if (call.expectsJson() && json.isEmpty()) {
            return failed(usage, result.tokenCount(), INCOMPLETE_ANSWER_MESSAGE, INVALID_JSON_ERROR);
        }
        T answer = call.decode().apply(sanitizedReply, json);
        if (answer == null) {
            return failed(usage, result.tokenCount(), INCOMPLETE_ANSWER_MESSAGE, INCOMPLETE_JSON_ERROR);
        }
        boolean blocked = call.expectsJson()
                ? safetyGuard.blocksAiJsonReply(json)
                : safetyGuard.blocksAiReply(sanitizedReply);
        if (blocked) {
            return failed(usage, result.tokenCount(), BLOCKED_OUTPUT_MESSAGE, BLOCKED_OUTPUT_LOG);
        }
        if (answer instanceof FeatureOutcome outcome && outcome.failureMessage() != null) {
            String failure = outcome.failureMessage();
            return failed(usage, result.tokenCount(), failure, failure);
        }

        logUsage(usage.entry(AiRequestStatus.SUCCESS, result.tokenCount(), sanitizedReply, null));
        return AiExecutionResult.success(answer);
    }

    /**
     * Logs a live video call the learner has spoken in. The browser calls the video service itself, so the call has no
     * other record: this row is the week's Talk with Xiaomei task and the admin's usage. It uses none of the quota.
     */
    public void logLiveCall(User user, String sessionId, String language) {
        AiRoute route = availabilityService.resolve(AiFeature.LIVE_VIDEO);
        if (route.available()) {
            logUsage(new Usage(user, sessionId, AiFeatureKey.XIAOMEI_CONVERSATION, language, route.provider(), null, 0)
                    .entry(AiRequestStatus.SUCCESS, null, null, null));
        }
    }

    /** Assesses speech using Tencent's measurements while validating {@code sessionId} on quota and usage writes. */
    public AiExecutionResult<TencentPronunciationClient.Assessment> assessPronunciation(
            User user, String sessionId, String language, String target, PracticeUpload audio) {
        if (!privacy.allows(user.getId(), Purpose.SPEECH)) return AiExecutionResult.unavailable();
        AiRoute route = availabilityService.resolve(AiFeature.PRONUNCIATION_CHECK);
        Usage usage = new Usage(user, sessionId, AiFeatureKey.PRACTICE_CHECK, language,
                TencentPronunciationClient.PROVIDER, null, contentLength(target));
        if (!route.available()) {
            return unavailable(usage, route);
        }
        if (safetyGuard.blocksAiRequest(target)) {
            return failed(usage, null, BLOCKED_INPUT_MESSAGE, BLOCKED_INPUT_LOG);
        }
        // A target the assessment would refuse uses none of the day's requests, like any request text.
        if (!TencentPronunciationClient.acceptsTarget(target)) {
            TencentPronunciationClient.Failure invalid = TencentPronunciationClient.Failure.INVALID_TARGET;
            return failed(usage, null, invalid.message, invalid.summary);
        }
        reserveQuota(usage);
        TencentPronunciationClient.Assessment assessment;
        try {
            assessment = pronunciationClient.assess(user.getId(), route.speech(), audio, target);
        } catch (RuntimeException exception) {
            log.warn("Pronunciation assessment failed with exception type {}.", exception.getClass().getSimpleName());
            return failed(usage, null, UNAVAILABLE_MESSAGE, PROVIDER_FAILED_ERROR);
        }
        if (assessment.failure() != null) {
            return failed(usage, null, assessment.failure().message, assessment.failure().summary);
        }
        logUsage(usage.entry(AiRequestStatus.SUCCESS, null, null, null));
        return AiExecutionResult.success(assessment);
    }

    private void reserveQuota(Usage usage) {
        try {
            usageLimiter.checkProviderCallAllowed(usage.user(), usage.sessionId());
        } catch (ResponseStatusException quotaExceeded) {
            if (quotaExceeded.getStatusCode() == TOO_MANY_REQUESTS) {
                logUsage(usage.entry(AiRequestStatus.FAILED, null, null, QUOTA_EXCEEDED_ERROR));
            }
            throw quotaExceeded;
        }
    }

    private <T> AiExecutionResult<T> unavailable(Usage usage, AiRoute route) {
        logUsage(usage.entry(AiRequestStatus.UNAVAILABLE, null, null, route.unavailableReason()));
        return AiExecutionResult.unavailable();
    }

    /** Logs a FAILED request and returns it: {@code userMessage} for the student, {@code errorSummary} for the log. */
    private <T> AiExecutionResult<T> failed(Usage usage, Integer tokenCount, String userMessage, String errorSummary) {
        logUsage(usage.entry(AiRequestStatus.FAILED, tokenCount, null, errorSummary));
        return AiExecutionResult.failed(userMessage);
    }

    private void logUsage(AiLogService.UsageEntry entry) {
        withInterruptSetAside(() -> aiLogService.logUsage(entry));
    }

    /**
     * Database work with the caller's interrupt status set aside. The Ask SparkBot stream interrupts its virtual worker
     * when it closes, which also cuts the provider call short; database I/O on an interrupted virtual thread would close
     * the pooled connection and fail, losing the log row. The status is restored for the caller, which then keeps
     * nothing of the turn.
     */
    private static <T> T withInterruptSetAside(Supplier<T> work) {
        boolean interrupted = Thread.interrupted();
        try {
            return work.get();
        } finally {
            if (interrupted) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private static int contentLength(String text) {
        return TextUtils.stripFormSpaces(text).length();
    }

    /** The parts of an AI-usage log row that stay the same for one request. */
    private record Usage(
            User user,
            String sessionId,
            AiFeatureKey feature,
            String language,
            String providerName,
            String modelName,
            int inputLength) {

        @Override
        public String toString() {
            return "Usage[feature=" + feature + ", inputLength=" + inputLength + "]";
        }

        AiLogService.UsageEntry entry(AiRequestStatus status, Integer tokenCount, String output, String errorSummary) {
            return new AiLogService.UsageEntry(user, sessionId, feature, language, status, providerName, modelName,
                    tokenCount, inputLength, contentLength(output), errorSummary);
        }
    }
}
