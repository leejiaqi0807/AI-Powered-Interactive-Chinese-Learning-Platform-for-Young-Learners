package com.example.aichinese.service.ai;

import static com.example.aichinese.service.ai.AiPromptBuilder.buildPrompt;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.TestPrincipals.userWithRoles;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;
import static org.springframework.http.HttpStatus.UNAUTHORIZED;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiChatSenderRole;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.entity.value.PronunciationFeedback;
import com.example.aichinese.service.ContentSafetyService;
import com.example.aichinese.service.FileStorageService.PracticeUpload;
import com.example.aichinese.service.PlatformSettingsService;

/**
 * Unit coverage of the one path every AI request takes ({@link AiGateway}) and of the bounded instructions
 * ({@link AiPromptBuilder}): an unavailable or blocked request never reaches the provider or the quota; provider outcomes
 * and quota rejections are logged once. A JSON reply must carry the fields the feature shows. Recordings use the
 * pronunciation provider with the same quota and privacy boundary.
 */
class AiGatewayTests {

    private static final String PROVIDER = "anthropic";
    private static final String MODEL = "claude-opus-5-5";
    private static final PracticeUpload RECORDING = new PracticeUpload(new byte[] { 1, 2, 3 }, "audio/webm");

    private final AiAvailabilityService availability = mock(AiAvailabilityService.class);
    private final PlatformSettingsService settings = mock(PlatformSettingsService.class);
    private final ContentSafetyService safetyGuard = spy(new ContentSafetyService(settings));
    private final AiUsageLimiter limiter = mock(AiUsageLimiter.class);
    private final AiProviderClient client = mock(AiProviderClient.class);
    private final TencentPronunciationClient pronunciation = mock(TencentPronunciationClient.class);
    private final AiLogService aiLogService = mock(AiLogService.class);
    private final com.example.aichinese.service.account.PrivacyLedger privacy = mock(com.example.aichinese.service.account.PrivacyLedger.class);
    private final AiGateway gateway = new AiGateway(privacy, availability, safetyGuard, limiter, client, pronunciation, aiLogService);
    private final User student = student();

    @Test
    void requestAndResultDiagnosticsKeepConversationAndSessionPrivate() {
        String privateText = "private lesson conversation";
        String sessionId = "private-test-session";
        var history = new AiProviderPrompt.AiMessage(AiChatSenderRole.USER, privateText);
        var call = AiGateway.AiCall.text(student, sessionId, AiFeatureKey.CHAT_TUTOR, "en", privateText)
                .withHistory(List.of(history));
        var prompt = new AiProviderPrompt("CHAT_TUTOR", privateText, privateText, false, List.of(history), null);
        var providerResult = AiProviderResult.success(privateText, 12);
        var result = AiExecutionResult.success(Map.of("reply", privateText));

        assertThat(List.of(call, prompt, history, providerResult, result))
                .allSatisfy(value -> assertThat(value.toString()).doesNotContain(privateText, sessionId));
        assertThat(call.toString()).contains("CHAT_TUTOR");
        assertThat(providerResult.toString()).contains("tokenCount=12");
        assertThat(result.toString()).contains("SUCCESS");
    }

    @BeforeEach
    void availableProviderWithImagesAndSpeech() {
        when(privacy.allows(any(), any())).thenReturn(true);
        when(availability.resolve(any())).thenAnswer(call -> {
            AiFeature feature = call.getArgument(0);
            return feature == AiFeature.PRONUNCIATION_CHECK
                    ? AiTestSupport.availableSpeech()
                    : AiTestSupport.available(feature, PROVIDER, MODEL);
        });
    }

    @ParameterizedTest
    @CsvSource({ "MASTER_SWITCH_OFF, disabled", "OFF, switched this AI feature off" })
    void anUnavailableFeatureAnswersWithTheFriendlyMessageAndLogsTheReason(AiFeatureProblem problem, String reason) {
        when(availability.resolve(AiFeature.CHAT_TUTOR))
                .thenReturn(AiRoute.unavailable(AiFeature.CHAT_TUTOR, problem, PROVIDER, MODEL));

        var result = gateway.execute(tutorCall("Hello"));

        assertThat(result.status()).isEqualTo(AiRequestStatus.UNAVAILABLE);
        assertThat(result.userMessage()).isEqualTo(AiExecutionResult.UNAVAILABLE_MESSAGE);
        verifyNoInteractions(client, limiter);
        assertThat(loggedEntry().errorSummary()).contains(reason);
    }

    @ParameterizedTest
    @CsvSource({"other, https://api.anthropic.com", "anthropic, https://example.invalid"})
    void consentForClaudeNeverPermitsAnAlternateDestination(String provider, String url) {
        var route = new AiRoute(AiFeature.CHAT_TUTOR, null, provider, MODEL,
                new AiTextTarget(provider, url, "synthetic", MODEL, null), null, null);
        when(availability.resolve(AiFeature.CHAT_TUTOR)).thenReturn(route);
        assertThat(gateway.execute(tutorCall("private")).status()).isEqualTo(AiRequestStatus.UNAVAILABLE);
        verifyNoInteractions(client, limiter, aiLogService);
    }

    @Test
    void safetyCheckBlocksUnsafeWordsBeforeTheProviderAndTheQuota() {
        when(safetyGuard.blocksAiRequest("unsafe words")).thenReturn(true);

        var result = gateway.execute(tutorCall("unsafe words"));

        assertThat(result.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(result.userMessage()).isEqualTo(AiGateway.BLOCKED_INPUT_MESSAGE);
        verify(client, never()).generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any());
        verify(limiter, never()).checkProviderCallAllowed(any(), any());
        assertThat(loggedEntry().errorSummary()).isEqualTo(AiGateway.BLOCKED_INPUT_LOG);
    }

    /** A line spoken in a live call was never screened: it stays away from the provider without blocking the next one. */
    @Test
    void anUnsafeEarlierTurnIsLeftOutInsteadOfBlockingTheChat() {
        when(safetyGuard.blocksAiRequest("unsafe history")).thenReturn(true);
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("好的。", 5));

        var result = gateway.execute(tutorCall("A fine message").withHistory(List.of(
                new AiProviderPrompt.AiMessage(AiChatSenderRole.ASSISTANT, "你好！"),
                new AiProviderPrompt.AiMessage(AiChatSenderRole.USER, "unsafe history"))));

        assertThat(result.status()).isEqualTo(AiRequestStatus.SUCCESS);
        assertThat(sentPrompt().messageHistory()).extracting(AiProviderPrompt.AiMessage::content).containsExactly("你好！");
    }

    @Test
    void anEarlierAnswerFollowsTheRuleItWasShownUnder() {
        // The word filter screens the learner's words, not what SparkBot answered while the AI safety check was off.
        when(settings.sensitiveWordFilterEnabled()).thenReturn(true);
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("好的。", 5));
        var history = List.of(new AiProviderPrompt.AiMessage(AiChatSenderRole.USER, "What does the poster say?"),
                new AiProviderPrompt.AiMessage(AiChatSenderRole.ASSISTANT, "毒品 means drugs."));
        var next = AiGateway.AiCall.text(student, "session-1", AiFeatureKey.CHAT_TUTOR, "en", "How do I say thanks?")
                .withHistory(history);

        assertThat(gateway.execute(next).status()).isEqualTo(AiRequestStatus.SUCCESS);
        assertThat(sentPrompt().messageHistory()).hasSize(2);

        clearInvocations(client);
        when(settings.aiSafetyCheckEnabled()).thenReturn(true);
        assertThat(gateway.execute(next).status()).isEqualTo(AiRequestStatus.SUCCESS);
        assertThat(sentPrompt().messageHistory()).singleElement()
                .extracting(AiProviderPrompt.AiMessage::content).isEqualTo("What does the poster say?");
    }

    @Test
    void aLiveCallIsLoggedWithoutUsingTheQuotaWhileLiveVideoIsAvailable() {
        when(availability.resolve(AiFeature.LIVE_VIDEO))
                .thenReturn(AiTestSupport.available(AiFeature.LIVE_VIDEO, "tavus", null))
                .thenReturn(AiRoute.unavailable(AiFeature.LIVE_VIDEO, AiFeatureProblem.OFF, null, null));

        gateway.logLiveCall(student, "session-1", "ms");
        // Switched off in the meantime: a page left open records nothing.
        gateway.logLiveCall(student, "session-1", "ms");

        AiLogService.UsageEntry entry = loggedEntry();
        assertThat(entry.feature()).isEqualTo(AiFeatureKey.XIAOMEI_CONVERSATION);
        assertThat(entry.status()).isEqualTo(AiRequestStatus.SUCCESS);
        assertThat(entry.providerName()).isEqualTo("tavus");
        assertThat(entry.language()).isEqualTo("ms");
        verify(limiter, never()).checkProviderCallAllowed(any(), any());
    }

    @Test
    void reachedQuotaIsLoggedAndRethrown() {
        doThrow(new ResponseStatusException(TOO_MANY_REQUESTS, "Daily AI request limit reached."))
                .when(limiter).checkProviderCallAllowed(any(), any());

        assertHttpError(() -> gateway.execute(tutorCall("Hi")), 429);
        assertThat(loggedEntry().status()).isEqualTo(AiRequestStatus.FAILED);
        verify(client, never()).generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any());
    }

    @Test
    void endedSessionIsRethrownWithoutMisreportingItAsAQuotaFailure() {
        ResponseStatusException ended = new ResponseStatusException(UNAUTHORIZED, "Session ended.");
        doThrow(ended).when(limiter).checkProviderCallAllowed(any(), any());

        assertThatThrownBy(() -> gateway.execute(tutorCall("Hi")))
                .isSameAs(ended);
        verifyNoInteractions(client, pronunciation, aiLogService);
    }

    @Test
    void usageDiagnosticsKeepStudentContentAndSessionPrivate() {
        String prompt = "  I enjoy sketching birds.  ";
        String reply = "  Tell me more about sketching.  ";
        String session = "test-session-at-the-usage-boundary";
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success(reply, 5));

        assertThat(gateway.execute(AiGateway.AiCall.text(student, session, AiFeatureKey.CHAT_TUTOR, "en", prompt))
                .succeeded()).isTrue();

        AiLogService.UsageEntry entry = loggedEntry();
        assertThat(entry.inputLength()).isEqualTo(prompt.strip().length());
        assertThat(entry.outputLength()).isEqualTo(reply.strip().length());
        assertThat(entry.toString()).contains("CHAT_TUTOR", "SUCCESS")
                .doesNotContain(prompt.strip(), reply.strip(), session);
    }

    @Test
    void jsonRepliesMustParseAndCarryTheFieldsTheFeatureShows() {
        var call = xiaomeiJsonCall();
        for (String malformed : List.of("not json", "{\"reply\":\"你好\"} []")) {
            when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success(malformed, 4));
            var invalid = gateway.execute(call);
            assertThat(invalid.status()).isEqualTo(AiRequestStatus.FAILED);
            assertThat(invalid.value()).isNull();
        }

        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("{\"other\":1}", 4));
        assertThat(gateway.execute(call).status()).isEqualTo(AiRequestStatus.FAILED);

        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("{\"reply\":\"你好\"}", 4));
        var success = gateway.execute(call);
        assertThat(success.succeeded()).isTrue();
        assertThat(success.value()).containsEntry("reply", "你好");
        List<AiLogService.UsageEntry> entries = loggedEntries(4);
        assertThat(entries.subList(0, 3)).allSatisfy(failed -> assertThat(failed.status()).isEqualTo(AiRequestStatus.FAILED));
        AiLogService.UsageEntry entry = entries.getLast();
        assertThat(entry.status()).isEqualTo(AiRequestStatus.SUCCESS);
        assertThat(entry.tokenCount()).isEqualTo(4);
    }

    @Test
    void ambiguousOrExcessivelyNestedAiJsonIsRejectedAndLogged() {
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any()))
                .thenReturn(AiProviderResult.success("{\"reply\":\"first\",\"reply\":\"last\"}", 4))
                .thenReturn(AiProviderResult.success("{\"reply\":" + "[".repeat(100) + "]".repeat(100) + "}", 7));
        assertThat(gateway.execute(xiaomeiJsonCall()).status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(gateway.execute(xiaomeiJsonCall()).status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(loggedEntries(2)).extracting(AiLogService.UsageEntry::tokenCount).containsExactly(4, 7);
    }

    @Test
    void providerFailuresAndUnsafeRepliesBecomeFailedRequests() {
        when(safetyGuard.blocksAiReply("unsafe reply")).thenReturn(true);
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any()))
                .thenReturn(AiProviderResult.failure("Provider request failed or timed out."))
                .thenReturn(AiProviderResult.success("unsafe reply", 2));
        var call = tutorCall("Hi");

        var failed = gateway.execute(call);
        assertThat(failed.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(failed.userMessage()).isEqualTo(AiExecutionResult.UNAVAILABLE_MESSAGE);

        var withheld = gateway.execute(call);
        assertThat(withheld.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(withheld.userMessage()).isEqualTo(AiGateway.BLOCKED_OUTPUT_MESSAGE);
        assertThat(loggedEntries(2))
                .extracting(AiLogService.UsageEntry::status)
                .containsExactly(AiRequestStatus.FAILED, AiRequestStatus.FAILED);
    }

    @Test
    void imageCallIsRejectedAsUnavailableWithoutConsumingQuotaWhenModelLacksImageSupport() {
        when(availability.resolve(AiFeature.HANDWRITING_CHECK)).thenReturn(AiRoute.unavailable(
                AiFeature.HANDWRITING_CHECK, AiFeatureProblem.NO_IMAGE_SUPPORT, "deepseek", "deepseek-chat"));

        var result = gateway.execute(AiGateway.AiCall.text(student, "session-1", AiFeatureKey.PRACTICE_CHECK, "en", "Check")
                .withImage(new AiProviderPrompt.AiImageInput(new byte[] { 1, 2, 3 }, "image/png")));

        assertThat(result.status()).isEqualTo(AiRequestStatus.UNAVAILABLE);
        assertThat(result.userMessage()).isEqualTo(AiExecutionResult.UNAVAILABLE_MESSAGE);
        verifyNoInteractions(limiter, client);
        assertThat(loggedEntry().errorSummary()).contains("image input");
    }

    @Test
    void aProviderThatCannotReadTheHandwritingConsumesQuotaButDoesNotLogASuccess() {
        record PhotoOutcome(String failureMessage) implements AiGateway.FeatureOutcome {}
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("{\"status\":\"UNREADABLE\"}", 8));
        var call = AiGateway.AiCall.json(student, "session-1", AiFeatureKey.PRACTICE_CHECK, "en", "Check",
                json -> new PhotoOutcome("UNREADABLE".equals(AiJson.text(json, "status")) ? "Retake the photo." : null))
                .withImage(new AiProviderPrompt.AiImageInput(new byte[] { 1, 2, 3 }, "image/png"));

        var result = gateway.execute(call);

        verify(limiter).checkProviderCallAllowed(student, "session-1");
        assertThat(result.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(result.userMessage()).isEqualTo("Retake the photo.");
        var entry = loggedEntry();
        assertThat(entry.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(entry.tokenCount()).isEqualTo(8);
        assertThat(entry.errorSummary()).isEqualTo(result.userMessage());
        assertThat(entry.outputLength()).isZero();
    }

    @Test
    void pronunciationSafetyBlockAndProviderExceptionReturnLoggedFailures() {
        when(safetyGuard.blocksAiRequest("谢谢")).thenReturn(true);
        var blocked = gateway.assessPronunciation(student, "session-1", "en", "谢谢", RECORDING);
        assertThat(blocked.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(blocked.userMessage()).isEqualTo(AiGateway.BLOCKED_INPUT_MESSAGE);
        verifyNoInteractions(limiter, pronunciation);

        when(safetyGuard.blocksAiRequest("谢谢")).thenReturn(false);
        when(pronunciation.assess(org.mockito.ArgumentMatchers.anyLong(), any(), eq(RECORDING), eq("谢谢"))).thenThrow(new IllegalStateException("socket reset"));
        var failed = gateway.assessPronunciation(student, "session-1", "en", "谢谢", RECORDING);
        assertThat(failed.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(failed.userMessage()).isEqualTo(AiExecutionResult.UNAVAILABLE_MESSAGE);
        assertThat(loggedEntries(2))
                .extracting(AiLogService.UsageEntry::errorSummary)
                .containsExactly(AiGateway.BLOCKED_INPUT_LOG, "Provider request failed or timed out.");
    }

    /** JSON unicode escapes cannot carry an unsafe word past the reply check: the decoded values are screened too. */
    @Test
    void escapedUnsafeWordsInAJsonReplyAreWithheld() {
        String escaped = "{\"reply\":{\"chinese\":\"\\u53bb\\u6b7b\"}}";
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success(escaped, 3));
        when(settings.aiSafetyCheckEnabled()).thenReturn(true);

        var withheld = gateway.execute(xiaomeiJsonCall());

        assertThat(withheld.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(withheld.userMessage()).isEqualTo(AiGateway.BLOCKED_OUTPUT_MESSAGE);
        assertThat(loggedEntry().errorSummary()).isEqualTo(AiGateway.BLOCKED_OUTPUT_LOG);
    }

    /** JSON leaf strings are screened individually so two adjacent benign fields cannot form a false-positive match. */
    @Test
    void benignAdjacentJsonFieldsDoNotTriggerCrossLeafReplyBlocks() {
        String reply = "{\"reply\":{\"first\":\"红色\",\"second\":\"情况\"}}";
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success(reply, 3));
        when(settings.aiSafetyCheckEnabled()).thenReturn(true);

        var result = gateway.execute(xiaomeiJsonCall());

        assertThat(result.succeeded()).isTrue();
        verifyNoInteractions(settings);
    }

    @Test
    void readsTheReplyPolicyOnlyOnceEvenWhenSeveralJsonFieldsMatch() {
        String reply = "{\"reply\":{\"lines\":[\"去死\",\"去死\"]},\"extra\":\"去死\"}";
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success(reply, 3));
        when(settings.aiSafetyCheckEnabled()).thenReturn(false);

        assertThat(gateway.execute(xiaomeiJsonCall()).succeeded()).isTrue();
        verify(settings).aiSafetyCheckEnabled();
    }

    @Test
    void chatLineBreaksAreNormalizedBeforePersistenceAndStreaming() {
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("你\r\n好\r再见", 4));
        assertThat(gateway.execute(tutorCall("Hi")).value()).isEqualTo("你\n好\n再见");
    }

    @Test
    void replyOfOnlyControlOrInvisibleCharactersIsAFailedRequest() {
        String nothingReadable = new String(new char[] { 0, 0x200B }) + "<|im_end|>";
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success(nothingReadable, 2));

        var result = gateway.execute(tutorCall("Hi"));

        assertThat(result.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(result.userMessage()).isEqualTo("The AI answer came back incomplete. Please try again.");
        AiLogService.UsageEntry entry = loggedEntry();
        assertThat(entry.errorSummary()).isEqualTo("Provider response text was empty.");
        assertThat(entry.tokenCount()).isEqualTo(2);
    }

    /** The provider is working, so the learner is told to try again, not that the AI is down. */
    @Test
    void anAnswerThatCannotBeUsedIsNotReportedAsAnOutage() {
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any()))
                .thenReturn(AiProviderResult.success("Here is your story", 2))
                .thenReturn(AiProviderResult.success("{\"title\":\"A story\"}", 2))
                .thenReturn(AiProviderResult.failure("Provider response was incomplete.", 2))
                .thenReturn(AiProviderResult.failure("Provider response text was empty.", 1))
                .thenReturn(AiProviderResult.failure("Provider answered with HTTP 503.", null));
        var call = AiGateway.AiCall.json(student, "s", AiFeatureKey.STORY_GENERATOR, "en", "Story", json -> null);

        for (int attempt = 0; attempt < 4; attempt++) {
            var result = gateway.execute(call);
            assertThat(result.status()).isEqualTo(AiRequestStatus.FAILED);
            assertThat(result.userMessage()).isEqualTo("The AI answer came back incomplete. Please try again.");
        }
        assertThat(gateway.execute(call).userMessage()).isEqualTo(AiExecutionResult.UNAVAILABLE_MESSAGE);
    }

    /** Waiting does not help with a question the provider declines: the learner has to word it differently. */
    @Test
    void anAnswerTheProviderDeclinedIsWithheldNotAnOutage() {
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.failure("Provider response was filtered.", 8));

        for (AiGateway.AiCall<?> call : List.of(tutorCall("Hi"), xiaomeiJsonCall())) {
            var result = gateway.execute(call);
            assertThat(result.status()).isEqualTo(AiRequestStatus.FAILED);
            assertThat(result.userMessage()).isEqualTo(AiGateway.BLOCKED_OUTPUT_MESSAGE);
        }
        assertThat(loggedEntries(2)).allSatisfy(entry -> {
            assertThat(entry.errorSummary()).isEqualTo("Provider response was filtered.");
            assertThat(entry.tokenCount()).isEqualTo(8);
        });
    }

    @Test
    void aChatStoppedDuringScreeningUsesNoQuotaAndNeverCallsTheProvider() {
        doAnswer(invocation -> {
            Thread.currentThread().interrupt();
            return false;
        }).when(safetyGuard).blocksAiRequest(any());
        try {
            var result = gateway.execute(tutorCall("Hello"));
            assertThat(result.status()).isEqualTo(AiRequestStatus.FAILED);
            assertThat(Thread.currentThread().isInterrupted()).isTrue();
        } finally {
            Thread.interrupted();
        }
        verifyNoInteractions(limiter, client);
        assertThat(loggedEntry().errorSummary()).isEqualTo("Stopped before the answer arrived.");
    }

    /**
     * The chat stream interrupts its worker when it closes, which cuts the provider call short: the request is still
     * logged with the interrupt set aside (database I/O would fail on it), and the caller still sees the interrupt.
     */
    @Test
    void anInterruptedCallerStillLogsTheRequestAndKeepsTheInterrupt() {
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenAnswer(invocation -> {
            Thread.currentThread().interrupt();
            return AiProviderResult.failure("Provider request failed or timed out.");
        });
        AtomicBoolean interruptedWhileLogging = new AtomicBoolean(true);
        doAnswer(invocation -> {
            interruptedWhileLogging.set(Thread.currentThread().isInterrupted());
            return null;
        }).when(aiLogService).logUsage(any());

        try {
            var result = gateway.execute(tutorCall("Hi"));

            assertThat(result.status()).isEqualTo(AiRequestStatus.FAILED);
            assertThat(interruptedWhileLogging).isFalse();
            assertThat(Thread.currentThread().isInterrupted()).as("the interrupt is kept for the caller").isTrue();
        } finally {
            Thread.interrupted();
        }
    }

    /**
     * The stream may close just as the provider answers. The reply is still screened with the interrupt set aside (the
     * AI safety check's setting may need a database read, which would fail on it) and logged, and the caller still sees
     * the interrupt.
     */
    @Test
    void aReplyArrivingAsTheStreamClosesIsStillScreenedAndLogged() {
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenAnswer(invocation -> {
            Thread.currentThread().interrupt();
            return AiProviderResult.success("你好 (nǐ hǎo)", 5);
        });
        AtomicBoolean interruptedWhileScreening = new AtomicBoolean(true);
        when(safetyGuard.blocksAiReply(any())).thenAnswer(invocation -> {
            interruptedWhileScreening.set(Thread.currentThread().isInterrupted());
            return false;
        });

        try {
            var result = gateway.execute(tutorCall("Hi"));

            assertThat(result.succeeded()).isTrue();
            assertThat(interruptedWhileScreening).isFalse();
            assertThat(loggedEntry().status()).isEqualTo(AiRequestStatus.SUCCESS);
            assertThat(Thread.currentThread().isInterrupted()).as("the interrupt is kept for the caller").isTrue();
        } finally {
            Thread.interrupted();
        }
    }

    @Test
    void recordingUsesTheAcousticAssessmentEvenWhenOpenAiIsUnavailable() {
        // Every text and image feature is unavailable; only the pronunciation check can be used.
        when(availability.resolve(any())).thenAnswer(call -> {
            AiFeature feature = call.getArgument(0);
            return feature == AiFeature.PRONUNCIATION_CHECK
                    ? AiTestSupport.availableSpeech()
                    : AiRoute.unavailable(feature, AiFeatureProblem.MISSING_KEY, PROVIDER, MODEL);
        });
        var feedback = new PronunciationFeedback(82, 88, 90, List.of(), List.of());
        when(pronunciation.assess(org.mockito.ArgumentMatchers.anyLong(), any(), eq(RECORDING), eq("谢谢")))
                .thenReturn(new TencentPronunciationClient.Assessment(78, feedback, null));

        var result = gateway.assessPronunciation(student, "session-42", "en", "谢谢", RECORDING);

        assertThat(result.status()).isEqualTo(AiRequestStatus.SUCCESS);
        assertThat(result.value().score()).isEqualTo(78);
        assertThat(result.value().feedback()).isEqualTo(feedback);
        verify(limiter).checkProviderCallAllowed(student, "session-42");
        verifyNoInteractions(client);
        assertThat(loggedEntry().providerName()).isEqualTo("tencent-soe");
    }

    /** A target the assessment would refuse is refused before the quota, like any request text. */
    @Test
    void aTargetNotInChineseCharactersUsesNoneOfTheDaysRequests() {
        var result = gateway.assessPronunciation(student, "session-1", "en", "hello", RECORDING);

        assertThat(result.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(result.userMessage()).isEqualTo("Enter the Mandarin target in Chinese characters.");
        verify(limiter, never()).checkProviderCallAllowed(any(), any());
        verifyNoInteractions(pronunciation);
        assertThat(loggedEntry().errorSummary()).isEqualTo("Invalid pronunciation target.");
    }

    @Test
    void silentRecordingAndMissingSpeechSupportNeverReachTheTextModel() {
        when(pronunciation.assess(org.mockito.ArgumentMatchers.anyLong(), any(), eq(RECORDING), eq("谢谢")))
                .thenReturn(TencentPronunciationClient.Assessment.failed(TencentPronunciationClient.Failure.NO_SPEECH));
        var silent = gateway.assessPronunciation(student, "session-1", "en", "谢谢", RECORDING);
        assertThat(silent.status()).isEqualTo(AiRequestStatus.FAILED);
        assertThat(silent.userMessage()).isEqualTo(
                "SparkBot couldn't hear any speech in this recording. Record it again a little closer to the microphone.");

        when(availability.resolve(AiFeature.PRONUNCIATION_CHECK)).thenReturn(AiRoute.unavailable(
                AiFeature.PRONUNCIATION_CHECK, AiFeatureProblem.NOT_CONFIGURED, "tencent-soe", null));
        var unsupported = gateway.assessPronunciation(student, "session-1", "en", "谢谢", RECORDING);
        assertThat(unsupported.status()).isEqualTo(AiRequestStatus.UNAVAILABLE);
        verify(client, never()).generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any());
        assertThat(loggedEntries(2))
                .extracting(AiLogService.UsageEntry::status)
                .containsExactly(AiRequestStatus.FAILED, AiRequestStatus.UNAVAILABLE);
    }

    @Test
    void systemInstructionIsBoundedForYoungAdultsAndFollowsInterfaceLanguage() {
        AiProviderPrompt english = buildPrompt(AiFeatureKey.CHAT_TUTOR, "en", "Hello", false, List.of(), null);
        AiProviderPrompt malay = buildPrompt(AiFeatureKey.CHAT_TUTOR, "ms", "Hello", false, List.of(), null);
        AiProviderPrompt chinese = buildPrompt(AiFeatureKey.CHAT_TUTOR, "zh-CN", "Hello", true, List.of(), null);
        AiProviderPrompt xiaomei = buildPrompt(AiFeatureKey.XIAOMEI_CONVERSATION, "en", "Hi", true, List.of(), null);
        AiProviderPrompt handwriting = buildPrompt(AiFeatureKey.PRACTICE_CHECK, "en", "Check", true, List.of(),
                new AiProviderPrompt.AiImageInput(new byte[] { 1, 2, 3 }, "image/png"));

        assertThat(english.systemInstruction())
                .contains("young adult Mandarin beginners (aged 18 to 25) in Malaysia", "HSK 1-2", "politely decline",
                        "never claim to be a teacher", "never give official grades", "clear, simple English",
                        // The pages show a reply as written, so its marks would be read as part of it.
                        "Write every text as plain text: no Markdown, asterisks, headings, bullet marks or tables.")
                .doesNotContainIgnoringCase("child")
                .doesNotContain("Xiaomei");
        assertThat(malay.systemInstruction()).contains("Bahasa Melayu");
        assertThat(chinese.systemInstruction()).contains("Write explanations in simple Simplified Chinese",
                "Return valid JSON only with no markdown fences or extra commentary.",
                "Write every text as plain text");
        assertThat(xiaomei.systemInstruction()).contains("you are Xiaomei (小美)", "one or two short sentences",
                "Never ask for the learner's full name");
        assertThat(handwriting.systemInstruction()).contains("a photo of their own handwriting", "Judge only what is visible",
                "not an official assessment");
    }

    @Test
    void promptBuilderRedactsDirectIdentifiersFromPromptAndHistory() {
        AiProviderPrompt prompt = buildPrompt(
                AiFeatureKey.XIAOMEI_CONVERSATION,
                "en",
                "My email is amy.tan@example.com and my phone is 012-345 6789, IC 990101-14-5678.",
                false,
                List.of(new AiProviderPrompt.AiMessage(AiChatSenderRole.USER, "Call me on +60 12-345 6789 or write to amélie@café.example or mei@school or o'neil@school.example")),
                null);

        assertThat(prompt.userPrompt())
                .doesNotContain("amy.tan@example.com", "012-345 6789", "990101-14-5678")
                .contains("[EMAIL]", "[PHONE]", "[ID_NUMBER]");
        assertThat(prompt.messageHistory().get(0).content()).isEqualTo("Call me on [PHONE] or write to [EMAIL] or [EMAIL] or [EMAIL]");
    }

    @Test
    void promptSentToTheProviderNeverCarriesTheStudentsNameOrEmail() {
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("你好 (nǐ hǎo)", 5));

        gateway.execute(tutorCall("How do I say hello?"));

        AiProviderPrompt prompt = sentPrompt();
        String everything = prompt.systemInstruction() + prompt.userPrompt();
        assertThat(everything).doesNotContain(student.getEmail(), "Aisyah", "Rahman");
        assertThat(loggedEntry().feature()).isEqualTo(AiFeatureKey.CHAT_TUTOR);
    }

    /** An Ask SparkBot text request. */
    private AiGateway.AiCall<String> tutorCall(String prompt) {
        return AiGateway.AiCall.text(student, "session-1", AiFeatureKey.CHAT_TUTOR, "en", prompt);
    }

    private AiGateway.AiCall<Map<String, Object>> xiaomeiJsonCall() {
        return AiGateway.AiCall.json(student, "session-1", AiFeatureKey.XIAOMEI_CONVERSATION, "en", "Reply as Xiaomei.",
                json -> json.containsKey("reply") ? json : null);
    }

    /** What the provider was asked in the only request since the last {@code clearInvocations}. */
    private AiProviderPrompt sentPrompt() {
        ArgumentCaptor<AiProviderPrompt> prompt = ArgumentCaptor.forClass(AiProviderPrompt.class);
        verify(client).generateText(org.mockito.ArgumentMatchers.anyLong(), any(), prompt.capture());
        return prompt.getValue();
    }

    /** The single usage-log row written by one gateway request. */
    private AiLogService.UsageEntry loggedEntry() {
        return loggedEntries(1).getFirst();
    }

    private List<AiLogService.UsageEntry> loggedEntries(int expectedCount) {
        ArgumentCaptor<AiLogService.UsageEntry> entries = ArgumentCaptor.forClass(AiLogService.UsageEntry.class);
        verify(aiLogService, times(expectedCount)).logUsage(entries.capture());
        return entries.getAllValues();
    }

    private static User student() {
        User user = userWithRoles(42L, RoleName.STUDENT);
        user.setEmail("student@example.com");
        user.setDisplayName("Aisyah Rahman");
        return user;
    }

    /** Each request uses its own feature's settings, and the usage log records that feature's provider and model. */
    @Test
    void eachFeatureIsSentWithItsOwnResolvedSettings() {
        when(availability.resolve(AiFeature.STORY_GENERATOR))
                .thenReturn(AiTestSupport.available(AiFeature.STORY_GENERATOR, "anthropic", "claude-opus-5-5"));
        when(client.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("{\"reply\":\"ok\"}", 3));

        gateway.execute(AiGateway.AiCall.json(student, "s", AiFeatureKey.STORY_GENERATOR, "en", "Story",
                json -> json));

        ArgumentCaptor<AiTextTarget> target = ArgumentCaptor.forClass(AiTextTarget.class);
        verify(client).generateText(org.mockito.ArgumentMatchers.anyLong(), target.capture(), any());
        assertThat(target.getValue().provider()).isEqualTo("anthropic");
        assertThat(target.getValue().model()).isEqualTo("claude-opus-5-5");
        assertThat(loggedEntry().providerName()).isEqualTo("anthropic");
        assertThat(loggedEntry().modelName()).isEqualTo("claude-opus-5-5");
    }
}
