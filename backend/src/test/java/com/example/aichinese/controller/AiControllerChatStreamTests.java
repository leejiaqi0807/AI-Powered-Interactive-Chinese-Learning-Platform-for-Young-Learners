package com.example.aichinese.controller;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.converter.StringHttpMessageConverter;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.dto.ai.AiChatResponse;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.exception.GlobalExceptionHandler;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AiPracticeCheckService;
import com.example.aichinese.service.AiResponseReportService;
import com.example.aichinese.service.AiService;
import com.example.aichinese.service.XiaomeiService;
import com.example.aichinese.service.ai.AiChatStreamRunner;
import com.example.aichinese.service.ai.AiHelperStatusService;
import com.example.aichinese.support.LearningApiTestClient;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Pins {@code POST /ai/chat/stream}: synchronous pre-flight errors return JSON before SSE starts, while streaming
 * failures send safe error events (daily quota verbatim, minute quota generic, unexpected failures generic).
 */
class AiControllerChatStreamTests {

    private static final AiService.PreparedChat PREPARED =
            new AiService.PreparedChat(new User(), "en", "Hello", null, List.of());

    private final AiService aiService = mock(AiService.class);
    private final AiChatStreamRunner streamRunner = new AiChatStreamRunner(aiService);
    private final MockMvc mockMvc = MockMvcBuilders
            .standaloneSetup(new AiController(aiService, streamRunner, mock(AiHelperStatusService.class),
                    mock(XiaomeiService.class), mock(AiPracticeCheckService.class), mock(AiResponseReportService.class)))
            .setMessageConverters(
                    new StringHttpMessageConverter(StandardCharsets.UTF_8),
                    new MappingJackson2HttpMessageConverter())
            .setControllerAdvice(new GlobalExceptionHandler())
            .setCustomArgumentResolvers(new AuthenticationPrincipalArgumentResolver())
            .build();
    private final LearningApiTestClient api = new LearningApiTestClient(mockMvc, new ObjectMapper());

    @AfterEach
    void shutdownRunner() {
        streamRunner.shutdown();
    }

    @Test
    void dailyQuotaMessageIsSentAsTheStreamError() throws Exception {
        when(aiService.prepareChat(any(), any())).thenReturn(PREPARED);
        when(aiService.completeChat(any(), any())).thenThrow(new ResponseStatusException(
                HttpStatus.TOO_MANY_REQUESTS, "Daily AI request limit reached."));

        assertThat(streamBody())
                .contains("event:error")
                .contains("Daily AI request limit reached.");
    }

    @Test
    void minuteQuotaUsesTheGenericRateLimitMessage() throws Exception {
        when(aiService.prepareChat(any(), any())).thenReturn(PREPARED);
        when(aiService.completeChat(any(), any())).thenThrow(new ResponseStatusException(
                HttpStatus.TOO_MANY_REQUESTS, "AI request limit reached. Please wait a minute before trying again."));

        assertThat(streamBody())
                .contains("event:error")
                .contains("You are doing that too often. Please wait a moment and try again.");
    }

    @Test
    void preflightNotFoundReturnsJsonBeforeOpeningSseStream() throws Exception {
        when(aiService.prepareChat(any(), any()))
                .thenThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "AI chat session was not found."));

        mockMvc.perform(MockMvcRequestBuilders.post(LearningApiTestClient.AI_CHAT_STREAM_PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.TEXT_EVENT_STREAM, MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"Hello\",\"languagePreference\":\"en\",\"sessionId\":999}"))
                .andExpect(MockMvcResultMatchers.status().isNotFound())
                .andExpect(MockMvcResultMatchers.jsonPath("$.message").value("AI chat session was not found."));
    }

    /**
     * The stream must still be open when the longest allowed provider deadline has passed, with room for the database
     * work around the call: otherwise an answer could be stored and counted while the student is shown an error.
     */
    @Test
    void theStreamOutlastsTheLongestProviderDeadline() {
        long longestProviderWait = TimeUnit.SECONDS.toMillis(AiProperties.MAX_TIMEOUT_SECONDS);
        assertThat(longestProviderWait + TimeUnit.SECONDS.toMillis(5)).isLessThanOrEqualTo(AiChatStreamRunner.CHAT_STREAM_TIMEOUT_MS);
    }

    @Test
    void successfulReplyStreamsDeltasBeforeCompleteWhileUnavailableSkipsDeltas() throws Exception {
        when(aiService.prepareChat(any(), any())).thenReturn(PREPARED);
        when(aiService.completeChat(any(), any())).thenReturn(
                new AiChatResponse(7L, 42L, "你好 (nǐ hǎo) means hello.", AiRequestStatus.SUCCESS));

        assertThat(streamBody())
                .containsSubsequence("event:delta", "你好 (nǐ hǎo)", "event:complete", "\"status\":\"SUCCESS\"");

        when(aiService.completeChat(any(), any())).thenReturn(
                new AiChatResponse(null, null, "AI Helper is currently unavailable.", AiRequestStatus.UNAVAILABLE));

        assertThat(streamBody())
                .doesNotContain("event:delta")
                .contains("event:complete", "AI Helper is currently unavailable.", "\"status\":\"UNAVAILABLE\"");
    }

    /** Only a failed write tells the server that the learner chose Stop, so a waiting stream keeps writing comments. */
    @Test
    void aWaitingStreamWritesCommentsBeforeTheAnswer() throws Exception {
        when(aiService.prepareChat(any(), any())).thenReturn(PREPARED);
        when(aiService.completeChat(any(), any())).thenAnswer(invocation -> {
            TimeUnit.MILLISECONDS.sleep(1_300);
            return new AiChatResponse(7L, 42L, "你好 means hello.", AiRequestStatus.SUCCESS);
        });

        assertThat(streamBody()).startsWith(":waiting\n\n").containsSubsequence("event:delta", "event:complete");
    }

    @Test
    void longRepliesWithSurrogatePairsSplitCleanlyAcrossMultipleDeltaEvents() throws Exception {
        // Place supplementary characters directly across UTF-16 multiples of STREAM_CHUNK_SIZE (24):
        // "🎉" occupies UTF-16 indices 23..24 and "𠀀" occupies indices 47..48.
        String reply = "a".repeat(23) + "🎉" + "b".repeat(22) + "𠀀𠀁𠀂";
        when(aiService.prepareChat(any(), any())).thenReturn(PREPARED);
        when(aiService.completeChat(any(), any())).thenReturn(
                new AiChatResponse(9L, 44L, reply, AiRequestStatus.SUCCESS));

        String body = streamBody();
        List<String> deltas = Arrays.stream(body.split("\n\n"))
                .filter(block -> block.startsWith("event:delta\n"))
                .map(block -> block.lines()
                        .filter(line -> line.startsWith("data:"))
                        .map(line -> line.substring("data:".length()))
                        .collect(Collectors.joining("\n")))
                .toList();
        assertThat(deltas).hasSize(3);
        assertThat(deltas).allSatisfy(chunk -> {
            assertThat(chunk).isNotEmpty().doesNotContain("\uFFFD", "?");
            assertThat(Character.isHighSurrogate(chunk.charAt(chunk.length() - 1))).isFalse();
            assertThat(Character.isLowSurrogate(chunk.charAt(0))).isFalse();
        });
        assertThat(String.join("", deltas)).isEqualTo(reply);
        assertThat(body).contains("event:complete", "\"status\":\"SUCCESS\"");
    }

    @Test
    void exceedingPerUserConcurrentStreamLimitReturns429Synchronously() throws Exception {
        User learner = new User();
        learner.setId(77L);
        learner.setEmail("stream-cap@example.com");
        SecurityUserDetails principal = new SecurityUserDetails(learner, true, "session-1");
        AiService.PreparedChat prepared = new AiService.PreparedChat(learner, "en", "Hello", null, List.of());
        CountDownLatch started = new CountDownLatch(3);
        CountDownLatch release = new CountDownLatch(1);
        when(aiService.completeChat(any(), any())).thenAnswer(invocation -> {
            started.countDown();
            release.await(5, TimeUnit.SECONDS);
            return new AiChatResponse(1L, 2L, "Done", AiRequestStatus.SUCCESS);
        });

        try {
            for (int i = 0; i < 3; i++) {
                streamRunner.stream(principal, prepared);
            }
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            assertHttpError(() -> streamRunner.stream(principal, prepared), 429);
        } finally {
            release.countDown();
        }
    }

    @Test
    void cancellingBlockedStreamsDoesNotReleaseCapacityUntilTheirWorkersExit() throws Exception {
        CountDownLatch started = new CountDownLatch(32);
        CountDownLatch interrupted = new CountDownLatch(1);
        when(aiService.prepareChat(any(), any())).thenReturn(PREPARED);
        CountDownLatch release = new CountDownLatch(1);
        when(aiService.completeChat(any(), any())).thenAnswer(invocation -> {
            started.countDown();
            try {
                release.await(10, TimeUnit.SECONDS);
            } catch (InterruptedException cancelled) {
                interrupted.countDown();
                release.await(10, TimeUnit.SECONDS);
                Thread.currentThread().interrupt();
            }
            return new AiChatResponse(1L, 2L, "Done", AiRequestStatus.SUCCESS);
        });
        try {
            var stream = mockMvc.perform(MockMvcRequestBuilders.post(LearningApiTestClient.AI_CHAT_STREAM_PATH)
                            .contentType(MediaType.APPLICATION_JSON)
                            .accept(MediaType.TEXT_EVENT_STREAM)
                            .content("{\"message\":\"Hello\"}"))
                    .andExpect(MockMvcResultMatchers.request().asyncStarted())
                    .andReturn();
            for (long id = 1; id < 32; id++) {
                User learner = new User();
                learner.setId(id);
                streamRunner.stream(new SecurityUserDetails(learner, true, "session-1"),
                        new AiService.PreparedChat(learner, "en", "Hello", null, List.of()));
            }
            assertThat(started.await(5, TimeUnit.SECONDS)).isTrue();
            stream.getRequest().getAsyncContext().complete();
            assertThat(interrupted.await(5, TimeUnit.SECONDS)).isTrue();
            assertHttpError(() -> streamRunner.stream(null, PREPARED), 429);
        } finally {
            release.countDown();
        }
    }

    @Test
    void otherFailuresStayGeneric() throws Exception {
        when(aiService.prepareChat(any(), any())).thenReturn(PREPARED);
        when(aiService.completeChat(any(), any())).thenThrow(new IllegalStateException("database detail"));

        assertThat(streamBody())
                .contains("event:error")
                .contains("AI chat stream failed. Please try again.")
                .doesNotContain("database detail");
    }

    private String streamBody() throws Exception {
        return api.chatStream(null, Map.of("message", "Hello", "languagePreference", "en"));
    }
}
