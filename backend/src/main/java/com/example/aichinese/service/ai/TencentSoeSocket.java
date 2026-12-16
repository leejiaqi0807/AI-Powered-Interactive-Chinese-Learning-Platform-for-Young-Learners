package com.example.aichinese.service.ai;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import org.springframework.stereotype.Component;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;

import jakarta.annotation.PreDestroy;

/** A single New Age assessment: wait for authorization, send PCM and end, then use the final aggregate. */
@Component
class TencentSoeSocket implements AutoCloseable {

    private static final int FRAME_MILLISECONDS = 40;
    private static final long FRAME_NANOS = TimeUnit.MILLISECONDS.toNanos(FRAME_MILLISECONDS);
    private static final int FRAME_BYTES = PracticeAudioDecoder.BYTES_PER_SECOND * FRAME_MILLISECONDS / 1000;
    private static final int MAX_MESSAGE_CHARS = 1_000_000;
    private static final String END_MESSAGE = "{\"type\":\"end\"}";
    /** The longest the connection and the server's go-ahead may take (never more than the whole assessment). */
    private static final int HANDSHAKE_MAX_SECONDS = 6;
    /** Streamed audio is paced in real time, so a streamed assessment also gets its duration plus this margin. */
    private static final long STREAMING_MARGIN_MILLIS = 5_000L;
    /** How long a failed send waits for a server frame that explains it. */
    private static final long SEND_FAILURE_GRACE_MILLIS = 500L;
    /** The ProtocolFailure reason of a socket the server closed before the final result. */
    private static final String CLOSED_EARLY = "closed_early";

    private HttpClient client;
    private boolean closed;
    private final ObjectReader frameReader;

    TencentSoeSocket(ObjectMapper mapper) {
        // Both the frame and a string-encoded result must describe one unambiguous assessment.
        frameReader = mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    }

    private synchronized HttpClient httpClient() {
        if (closed) {
            throw new IllegalStateException("Tencent SOE socket is closed.");
        }
        if (client == null) {
            client = HttpClient.newHttpClient();
        }
        return client;
    }

    JsonNode assess(URI uri, byte[] pcm, boolean recordingMode, int timeoutSeconds)
            throws InterruptedException, ExecutionException, TimeoutException {
        ReplyListener listener = new ReplyListener();
        long start = System.nanoTime();
        long deadline = start + TimeUnit.SECONDS.toNanos(timeoutSeconds)
                + (recordingMode ? 0 : TimeUnit.MILLISECONDS.toNanos(STREAMING_MARGIN_MILLIS
                        + 1_000L * pcm.length / PracticeAudioDecoder.BYTES_PER_SECOND));
        int handshakeSeconds = Math.min(HANDSHAKE_MAX_SECONDS, timeoutSeconds);
        long handshakeDeadline = start + TimeUnit.SECONDS.toNanos(handshakeSeconds);
        CompletableFuture<WebSocket> connection = httpClient().newWebSocketBuilder()
                .connectTimeout(Duration.ofSeconds(handshakeSeconds)).buildAsync(uri, listener);
        WebSocket socket = null;
        try {
            socket = await(connection, handshakeDeadline);
            await(listener.ready, handshakeDeadline);
            try {
                if (!recordingMode) {
                    stream(socket, pcm, listener.result, deadline);
                } else if (!listener.result.isDone()) {
                    await(socket.sendBinary(ByteBuffer.wrap(pcm), true), deadline);
                }
                if (!listener.result.isDone()) {
                    await(socket.sendText(END_MESSAGE, true), deadline);
                }
            } catch (ExecutionException sendFailure) {
                return recoverFromSendFailure(listener.result, sendFailure, deadline);
            }
            return await(listener.result, deadline);
        } finally {
            listener.abort();
            if (socket == null) {
                connection.cancel(true);
            } else {
                socket.abort();
            }
        }
    }

    @Override
    @PreDestroy
    public synchronized void close() {
        closed = true;
        if (client != null) {
            client.shutdownNow();
            client = null;
        }
    }

    private static void stream(WebSocket socket, byte[] pcm, CompletableFuture<JsonNode> result, long deadline)
            throws InterruptedException, ExecutionException, TimeoutException {
        long nextFrame = System.nanoTime();
        for (int offset = 0; offset < pcm.length && !result.isDone(); offset += FRAME_BYTES) {
            if (deadline - System.nanoTime() <= 0) {
                throw new TimeoutException();
            }
            int length = Math.min(FRAME_BYTES, pcm.length - offset);
            await(socket.sendBinary(ByteBuffer.wrap(pcm, offset, length), true), deadline);
            if (offset + length == pcm.length) {
                return;
            }
            // Pace against the original start time. A final frame or error wakes us before the next send.
            nextFrame += FRAME_NANOS;
            long now = System.nanoTime();
            long wait = Math.min(nextFrame - now, deadline - now);
            if (wait > 0) {
                try {
                    result.get(wait, TimeUnit.NANOSECONDS);
                } catch (TimeoutException | ExecutionException done) {
                    // The loop checks the deadline and result again. assess() reads any server failure.
                }
            }
        }
    }

    private static JsonNode recoverFromSendFailure(
            CompletableFuture<JsonNode> result, ExecutionException sendFailure, long deadline)
            throws InterruptedException, ExecutionException {
        if (!result.isDone() && !(sendFailure.getCause() instanceof IOException)) {
            throw sendFailure;
        }
        try {
            long now = System.nanoTime();
            long grace = TimeUnit.MILLISECONDS.toNanos(SEND_FAILURE_GRACE_MILLIS);
            return await(result, now + Math.min(deadline - now, grace));
        } catch (TimeoutException ignored) {
            // No server frame arrived before grace elapsed; propagate the send failure.
        } catch (ExecutionException serverFailure) {
            Throwable cause = serverFailure.getCause();
            if (cause instanceof ServiceFailure
                    || (cause instanceof ProtocolFailure protocol && !CLOSED_EARLY.equals(protocol.reason()))) {
                throw serverFailure;
            }
        }
        throw sendFailure;
    }

    private static <T> T await(CompletableFuture<T> future, long deadline)
            throws InterruptedException, ExecutionException, TimeoutException {
        if (future.isDone()) {
            return future.get();
        }
        long remainingNanos = deadline - System.nanoTime();
        if (remainingNanos <= 0) {
            throw new TimeoutException();
        }
        return future.get(remainingNanos, TimeUnit.NANOSECONDS);
    }

    /** A non-zero error code returned by the Tencent SOE protocol frame. */
    static final class ServiceFailure extends Exception {
        private final int code;

        ServiceFailure(int code) {
            this.code = code;
        }

        int code() {
            return code;
        }
    }

    /** A local transport or framing error (oversized payload, invalid JSON, missing aggregate, or early close). */
    static final class ProtocolFailure extends Exception {
        private final String reason;

        ProtocolFailure(String reason) {
            this.reason = reason;
        }

        String reason() {
            return reason;
        }
    }

    private final class ReplyListener implements WebSocket.Listener {
        private final CompletableFuture<Void> ready = new CompletableFuture<>();
        private final CompletableFuture<JsonNode> result = new CompletableFuture<>();
        private final StringBuilder message = new StringBuilder();
        private volatile boolean aborted;
        private volatile WebSocket openedSocket;
        private JsonNode aggregate;

        @Override
        public void onOpen(WebSocket socket) {
            openedSocket = socket;
            if (aborted) {
                socket.abort();
                return;
            }
            socket.request(1);
        }

        void abort() {
            aborted = true;
            WebSocket socket = openedSocket;
            if (socket != null) {
                socket.abort();
            }
        }

        @Override
        public CompletionStage<?> onText(WebSocket socket, CharSequence data, boolean last) {
            if (data.length() > MAX_MESSAGE_CHARS - message.length()) {
                failed(new ProtocolFailure("oversized_message"));
            } else {
                message.append(data);
                if (last) {
                    readMessage();
                    message.setLength(0);
                }
            }
            if (!result.isDone()) {
                socket.request(1);
            }
            return null;
        }

        private void readMessage() {
            try {
                JsonNode frame = frameReader.readTree(message.toString());
                JsonNode codeNode = frame == null ? null : frame.get("code");
                if (codeNode == null) {
                    failed(new ProtocolFailure("missing_code"));
                    return;
                }
                if (!codeNode.isIntegralNumber() || !codeNode.canConvertToInt()) {
                    failed(new ProtocolFailure("invalid_code"));
                    return;
                }
                int code = codeNode.intValue();
                if (code != 0) {
                    failed(new ServiceFailure(code));
                    return;
                }
                ready.complete(null);
                boolean finished = "1".equals(frame.path("final").asText());
                JsonNode latest = frame.path("result");
                if (latest.isTextual()) {
                    latest = frameReader.readTree(latest.textValue());
                }
                if (latest != null && latest.isObject() && !latest.isEmpty()
                        && (finished || !latest.hasNonNull("SentenceId") || "-1".equals(latest.path("SentenceId").asText()))) {
                    aggregate = latest;
                }
                if (finished) {
                    if (aggregate == null) failed(new ProtocolFailure("missing_aggregate"));
                    else result.complete(aggregate);
                }
            } catch (JsonProcessingException exception) {
                failed(new ProtocolFailure("invalid_json"));
            }
        }

        @Override
        public CompletionStage<?> onClose(WebSocket socket, int status, String reason) {
            failed(new ProtocolFailure(CLOSED_EARLY));
            return null;
        }

        @Override
        public void onError(WebSocket socket, Throwable error) {
            failed(error);
        }

        private void failed(Throwable error) {
            ready.completeExceptionally(error);
            result.completeExceptionally(error);
        }
    }
}
