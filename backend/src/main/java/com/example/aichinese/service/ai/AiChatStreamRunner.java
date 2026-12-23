package com.example.aichinese.service.ai;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import com.example.aichinese.dto.ai.AiChatResponse;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AiService;
import com.example.aichinese.util.RequestIdHolder;

import jakarta.annotation.PreDestroy;

import lombok.RequiredArgsConstructor;

/**
 * Streams a prepared Ask SparkBot chat turn as UTF-8 Server-Sent Events on a dedicated virtual thread, preserving
 * request-ID logging context, arming cancellation callbacks before work starts, and keeping internal errors generic.
 */
@Component
@RequiredArgsConstructor
public class AiChatStreamRunner {

    private static final Logger log = LoggerFactory.getLogger(AiChatStreamRunner.class);

    /**
     * How long the stream stays open. Longer than the provider deadline can be ({@code AiProperties
     * .MAX_TIMEOUT_SECONDS}) plus the database work around it, so a turn is always answered before the stream closes.
     */
    public static final long CHAT_STREAM_TIMEOUT_MS = TimeUnit.SECONDS.toMillis(45);
    /** The generic error event of a stream that failed unexpectedly (the page translates it). */
    private static final String STREAM_FAILED_MESSAGE = "AI chat stream failed. Please try again.";
    private static final int STREAM_CHUNK_SIZE = 24;
    /**
     * How often a waiting stream writes an SSE comment, which the page ignores. Tomcat reports a closed connection only
     * when a write fails, so without one "Stop" would leave the turn running and store it.
     */
    private static final long HEARTBEAT_MS = 1_000;
    private static final int MAX_CONCURRENT_STREAMS = 32;
    private static final int MAX_STREAMS_PER_USER = 3;

    private final AiService aiService;
    private final ExecutorService streamExecutor =
            Executors.newThreadPerTaskExecutor(Thread.ofVirtual().name("ai-chat-stream-", 0).factory());
    // At most 32 entries. A stream holds its slot until the worker exits, even after cancellation.
    private final List<Long> activeUsers = new ArrayList<>(MAX_CONCURRENT_STREAMS);

    @PreDestroy
    public void shutdown() {
        streamExecutor.shutdownNow();
    }

    public SseEmitter stream(SecurityUserDetails currentUser, AiService.PreparedChat prepared) {
        Long userId = prepared.user().getId();
        acquireSlot(userId);
        try {
            SseEmitter emitter = new SseEmitter(CHAT_STREAM_TIMEOUT_MS);
            String requestId = RequestIdHolder.get();
            FutureTask<Void> task = new FutureTask<>(
                    () -> sendTurn(emitter, currentUser, prepared, requestId), null);
            emitter.onCompletion(() -> task.cancel(true));
            emitter.onError(ignored -> task.cancel(true));
            emitter.onTimeout(() -> {
                completeQuietly(emitter);
                task.cancel(true);
            });
            // Always run the outer cleanup, even when the emitter cancelled the inner task before it started.
            streamExecutor.execute(() -> {
                try {
                    task.run();
                } finally {
                    releaseSlot(userId);
                }
            });
            streamExecutor.execute(() -> watchConnection(emitter, task));
            return emitter;
        } catch (RuntimeException | Error startupFailure) {
            releaseSlot(userId);
            throw startupFailure;
        }
    }

    /** Cancels the turn as soon as the learner's side of the stream is gone. */
    private static void watchConnection(SseEmitter emitter, FutureTask<Void> task) {
        try {
            while (true) {
                Thread.sleep(HEARTBEAT_MS);
                if (task.isDone()) {
                    return;
                }
                emitter.send(SseEmitter.event().comment("waiting"));
            }
        } catch (IOException closed) {
            task.cancel(true);
        } catch (IllegalStateException answered) {
            // The turn completed the stream between the check and the write.
        } catch (InterruptedException shutdown) {
            Thread.currentThread().interrupt();
        }
    }

    private synchronized void acquireSlot(Long userId) {
        if (activeUsers.size() >= MAX_CONCURRENT_STREAMS
                || Collections.frequency(activeUsers, userId) >= MAX_STREAMS_PER_USER) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, AiUsageLimiter.MINUTE_LIMIT_MESSAGE);
        }
        activeUsers.add(userId);
    }

    private synchronized void releaseSlot(Long userId) {
        activeUsers.remove(userId);
    }

    private void sendTurn(SseEmitter emitter, SecurityUserDetails currentUser, AiService.PreparedChat prepared,
            String requestId) {
        Long userId = prepared.user().getId();
        RequestIdHolder.bind(requestId);
        boolean writingToEmitter = false;
        try {
            AiChatResponse response = aiService.completeChat(currentUser, prepared);
            writingToEmitter = true;
            // Stream deltas only for successful model replies; non-SUCCESS responses carry fixed English server
            // messages that the frontend localizes on receipt of the complete event.
            if (Thread.currentThread().isInterrupted()
                    || (response.status() == AiRequestStatus.SUCCESS
                            && !sendChunkedText(emitter, response.aiResponse()))) {
                completeQuietly(emitter);
                return;
            }
            emitter.send(SseEmitter.event().name("complete").data(response, MediaType.APPLICATION_JSON));
            emitter.complete();
        } catch (Exception exception) {
            if (exception instanceof IOException
                    || (writingToEmitter && exception instanceof IllegalStateException)
                    || Thread.currentThread().isInterrupted()) {
                log.debug("AI chat stream ended early for user id {} ({}).", userId, exception.getClass().getSimpleName());
                completeQuietly(emitter);
            } else {
                log.warn("AI chat stream failed for user id {} with exception type {}.",
                        userId, exception.getClass().getSimpleName());
                completeWithSafeError(emitter, safeStreamErrorMessage(exception));
            }
        } catch (Error error) {
            log.error("AI chat stream aborted with fatal error for user id {}: {}", userId, error.getClass().getSimpleName());
            completeWithSafeError(emitter, STREAM_FAILED_MESSAGE);
            throw error;
        } finally {
            RequestIdHolder.unbind();
        }
    }

    private static boolean sendChunkedText(SseEmitter emitter, String text) throws IOException {
        if (text == null || text.isEmpty()) {
            return true;
        }
        int remaining = text.codePointCount(0, text.length());
        for (int start = 0; remaining > 0;) {
            if (Thread.currentThread().isInterrupted()) {
                return false;
            }
            int chunkSize = Math.min(STREAM_CHUNK_SIZE, remaining);
            int end = text.offsetByCodePoints(start, chunkSize);
            emitter.send(SseEmitter.event()
                    .name("delta")
                    .data(text.substring(start, end)));
            start = end;
            remaining -= chunkSize;
        }
        return !Thread.currentThread().isInterrupted();
    }

    /**
     * 4xx errors raised while streaming (a reached AI quota, a session invalidated mid-request) go through
     * {@link FriendlyErrorMessageResolver}; unexpected 5xx or internal exceptions stay generic.
     */
    private static String safeStreamErrorMessage(Exception exception) {
        if (exception instanceof ResponseStatusException statusException
                && statusException.getStatusCode().is4xxClientError()) {
            return FriendlyErrorMessageResolver.resolve(statusException.getStatusCode(), statusException.getReason());
        }
        return STREAM_FAILED_MESSAGE;
    }

    private static void completeQuietly(SseEmitter emitter) {
        try {
            emitter.complete();
        } catch (IllegalStateException ignored) {
            // Stream was already completed on timeout or disconnect.
        }
    }

    private static void completeWithSafeError(SseEmitter emitter, String message) {
        try {
            emitter.send(SseEmitter.event()
                    .name("error")
                    .data(message));
        } catch (IOException | IllegalStateException ignored) {
            // Client may have disconnected; the caller already logged a safe failure summary.
        }
        completeQuietly(emitter);
    }
}
