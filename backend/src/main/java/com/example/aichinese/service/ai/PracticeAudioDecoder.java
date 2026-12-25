package com.example.aichinese.service.ai;

import java.io.IOException;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.service.FileStorageService.PracticeUpload;
import com.example.aichinese.service.ai.TencentPronunciationClient.Failure;

import lombok.RequiredArgsConstructor;

/** Decodes a validated upload to the raw 16 kHz, 16-bit, mono PCM expected by Tencent. Uses only pipes. */
@Component
@RequiredArgsConstructor
class PracticeAudioDecoder {

    private static final Logger log = LoggerFactory.getLogger(PracticeAudioDecoder.class);
    private static final int SAMPLE_RATE_HZ = 16_000;
    static final int BYTES_PER_SECOND = SAMPLE_RATE_HZ * Short.BYTES;
    private static final int MAX_SECONDS = 300;
    private static final int MAX_BYTES = MAX_SECONDS * BYTES_PER_SECOND;
    private static final int TIMEOUT_SECONDS = 15;
    private static final int MAX_CONCURRENT_DECODES = Math.clamp(Runtime.getRuntime().availableProcessors(), 2, 8);
    private static final int PERMIT_TIMEOUT_SECONDS = 5;

    private final AiProperties properties;
    /** Bulkhead limiting concurrent FFmpeg processes and in-memory PCM buffers. */
    private final Semaphore decodePermits = new Semaphore(MAX_CONCURRENT_DECODES, true);

    byte[] pcm(PracticeUpload audio) throws DecodeException {
        if (audio == null || audio.contentType() == null || audio.data() == null || audio.data().length == 0) {
            throw new DecodeException(Failure.UNREADABLE_AUDIO);
        }
        String format = switch (audio.contentType()) {
            case "audio/webm", "video/webm" -> "matroska";
            case "audio/wav", "audio/x-wav" -> "wav";
            case "audio/mpeg", "audio/mp3" -> "mp3";
            default -> throw new DecodeException(Failure.UNREADABLE_AUDIO);
        };
        boolean acquired;
        try {
            acquired = decodePermits.tryAcquire(PERMIT_TIMEOUT_SECONDS, TimeUnit.SECONDS);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new DecodeException(Failure.DECODER_UNAVAILABLE);
        }
        if (!acquired) {
            log.warn("FFmpeg audio decoder busy; rejecting upload after {}s wait.", PERMIT_TIMEOUT_SECONDS);
            throw new DecodeException(Failure.DECODER_UNAVAILABLE);
        }
        try {
            return decodeWithFfmpeg(audio.data(), format);
        } finally {
            decodePermits.release();
        }
    }

    private Process startDecoder(String format) throws IOException {
        // Request one extra second so an overlong recording can be rejected instead of silently truncated.
        return new ProcessBuilder(properties.getPronunciation().getFfmpegPath(),
                "-hide_banner", "-loglevel", "error", "-nostdin", "-max_alloc", "33554432", "-threads", "1",
                "-protocol_whitelist", "pipe", "-f", format, "-i", "pipe:0", "-map", "0:a:0",
                "-t", Integer.toString(MAX_SECONDS + 1),
                "-ac", "1", "-ar", Integer.toString(SAMPLE_RATE_HZ), "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1")
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start();
    }

    private byte[] decodeWithFfmpeg(byte[] audio, String format) throws DecodeException {
        try (var io = Executors.newVirtualThreadPerTaskExecutor()) {
            Process decoder = startDecoder(format);
            try {
                // Drain output while writing input. Either pipe can fill before the other closes.
                io.execute(() -> {
                    try (var input = decoder.getOutputStream()) {
                        input.write(audio);
                    } catch (IOException ignored) {
                        // The decoder can close its input early. Its output and exit code decide the result.
                    }
                });
                var output = io.submit(() -> {
                    try (var decoded = decoder.getInputStream()) {
                        return decoded.readNBytes(MAX_BYTES + Short.BYTES);
                    }
                });
                byte[] pcm = output.get(TIMEOUT_SECONDS, TimeUnit.SECONDS);
                validateOutput(decoder, pcm.length);
                return pcm;
            } finally {
                // Close the pipes before waiting for the I/O tasks, even if a task failed to start.
                if (decoder.isAlive()) {
                    decoder.destroyForcibly();
                }
                io.shutdownNow();
            }
        } catch (IOException exception) {
            log.warn("FFmpeg audio decoder could not start ({}).", exception.getClass().getSimpleName());
            throw new DecodeException(Failure.DECODER_UNAVAILABLE);
        } catch (ExecutionException exception) {
            Throwable cause = exception.getCause();
            if (cause instanceof Error error) {
                throw error;
            }
            log.warn("FFmpeg audio decoding stream failed ({}).",
                    cause == null ? "Unknown" : cause.getClass().getSimpleName());
            throw new DecodeException(Failure.UNREADABLE_AUDIO);
        } catch (TimeoutException exception) {
            log.warn("FFmpeg audio decoder timed out after {} seconds.", TIMEOUT_SECONDS);
            throw new DecodeException(Failure.DECODER_UNAVAILABLE);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new DecodeException(Failure.DECODER_UNAVAILABLE);
        }
    }

    private static void validateOutput(Process decoder, int bytes) throws DecodeException, InterruptedException {
        if (bytes > MAX_BYTES) {
            throw new DecodeException(Failure.AUDIO_TOO_LONG);
        }
        if (!decoder.waitFor(1, TimeUnit.SECONDS)) {
            log.warn("FFmpeg audio decoder did not exit cleanly within shutdown grace period.");
            throw new DecodeException(Failure.DECODER_UNAVAILABLE);
        }
        if (decoder.exitValue() != 0 || bytes == 0 || bytes % Short.BYTES != 0) {
            log.warn("FFmpeg audio decoding failed (exitCode={}, decodedBytes={}).", decoder.exitValue(), bytes);
            throw new DecodeException(Failure.UNREADABLE_AUDIO);
        }
    }

    static class DecodeException extends Exception {
        private final Failure failure;

        DecodeException(Failure failure) {
            this.failure = failure;
        }

        Failure failure() {
            return failure;
        }
    }
}
