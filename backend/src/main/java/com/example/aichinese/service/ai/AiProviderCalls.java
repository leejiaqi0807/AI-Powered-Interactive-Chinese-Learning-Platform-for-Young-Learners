package com.example.aichinese.service.ai;

import java.time.Duration;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import org.slf4j.Logger;
import org.springframework.web.client.ResourceAccessException;

/**
 * What every provider client shares: the overall deadline on one provider call, the reply text as a result, and the
 * failure results and log line.
 */
final class AiProviderCalls {

    static final String NOT_CONFIGURED_ERROR = "AI provider is not configured.";
    static final String FILTERED_ERROR = "Provider response was filtered.";
    static final String INCOMPLETE_ERROR = "Provider response was incomplete.";

    private AiProviderCalls() {
    }

    /**
     * Runs {@code call} on {@code executor} and returns its result. The call is abandoned (interrupted, which closes
     * its connection where the client allows) at {@code deadline}, or when the waiting thread is interrupted; then a
     * {@link ResourceAccessException} reports it like any other connection failure. A runtime exception or error from
     * the call is rethrown as is.
     */
    static <T> T within(ExecutorService executor, Duration deadline, Callable<T> call) {
        Future<T> running = executor.submit(call);
        try {
            return running.get(deadline.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException timedOut) {
            running.cancel(true);
            throw new ResourceAccessException("AI provider call exceeded its " + deadline.toSeconds() + " s deadline.");
        } catch (InterruptedException interrupted) {
            running.cancel(true);
            Thread.currentThread().interrupt();
            throw new ResourceAccessException("AI provider call was interrupted.");
        } catch (ExecutionException failed) {
            if (failed.getCause() instanceof RuntimeException runtime) {
                throw runtime;
            }
            if (failed.getCause() instanceof Error error) {
                throw error;
            }
            throw new ResourceAccessException("AI provider call failed.");
        }
    }

    /** The reply text as the result: a failure when it is missing or blank, otherwise stripped, with its token count. */
    static AiProviderResult textResult(String text, Integer tokens) {
        if (text == null || text.isBlank()) {
            return AiProviderResult.failure(AiGateway.EMPTY_REPLY_ERROR, tokens);
        }
        return AiProviderResult.success(text.strip(), tokens);
    }

    /**
     * The usage-log summary of a call the provider answered with an error status (a wrong API key, an unknown model,
     * no credit, the provider's own rate limit). Never the response body or error message, which can echo part of the
     * key or quote the request.
     */
    static String httpStatusSummary(int statusCode) {
        return "Provider answered with HTTP " + statusCode + ".";
    }

    /**
     * Logs a failed call (at debug level when the waiting thread was cancelled, since nobody waits for the reply any
     * more) and returns it as a failure with the usage-log {@code summary}.
     */
    static AiProviderResult failure(Logger log, AiProviderPrompt prompt, RuntimeException failure, String summary) {
        if (Thread.currentThread().isInterrupted()) {
            log.debug("AI provider request cancelled for feature {} ({})",
                    prompt.featureKey(), failure.getClass().getSimpleName());
        } else {
            log.warn("AI provider request failed for feature {} with exception type {}: {}",
                    prompt.featureKey(), failure.getClass().getSimpleName(), summary);
        }
        return AiProviderResult.failure(summary);
    }
}
