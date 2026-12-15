package com.example.aichinese.service.ai;

import java.net.URI;
import java.time.Duration;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import jakarta.annotation.PreDestroy;

import org.springframework.boot.http.client.ClientHttpRequestFactorySettings;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.web.client.DefaultResponseErrorHandler;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.RestTemplate;

import com.example.aichinese.config.AiProperties;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.NullNode;

import lombok.extern.slf4j.Slf4j;

/** One HTTP client for every text and image protocol. Targets and credentials belong to the current call only. */
@Slf4j
@Component
public class AiProviderClient {

    private final int maxOutputTokens;
    /**
     * The most one provider call may take in total. Connect and read timeouts alone do not bound it (a slow connection
     * plus a reply that trickles in can each stay just under them), so {@link #within} also gives up at this deadline:
     * the caller (the chat stream, the browser) must never still be waiting when the server stops.
     */
    private final Duration deadline;
    private final RestTemplate restTemplate;
    private final ExecutorService callExecutor = Executors.newThreadPerTaskExecutor(
            Thread.ofVirtual().name("ai-provider-call-", 0).factory());

    public AiProviderClient(AiProperties aiProperties, RestTemplateBuilder restTemplateBuilder) {
        this.maxOutputTokens = aiProperties.getMaxOutputTokens();
        this.deadline = Duration.ofSeconds(aiProperties.getTimeoutSeconds());
        // Connect and read timeouts both use the configured AI timeout too (SDD 5.6); never follow 3xx redirects so
        // bearer credentials cannot be forwarded to an unvalidated host, and treat any non-2xx status (including 3xx)
        // as an HTTP failure so it logs and records its status code instead of reporting an empty response body.
        this.restTemplate = restTemplateBuilder
                .connectTimeout(deadline)
                .readTimeout(deadline)
                .redirects(ClientHttpRequestFactorySettings.Redirects.DONT_FOLLOW)
                .errorHandler(new DefaultResponseErrorHandler() {
                    @Override
                    protected boolean hasError(HttpStatusCode statusCode) {
                        return !statusCode.is2xxSuccessful();
                    }
                })
                .build();
    }

    @PreDestroy
    void close() {
        callExecutor.shutdownNow();
    }

    public AiProviderResult generateText(AiTextTarget target, AiProviderPrompt prompt) {
        AiProtocol protocol = target == null ? null : AiProtocol.forProvider(target.provider());
        if (protocol == null || !target.complete()) {
            return AiProviderResult.failure("AI provider is not configured.");
        }
        try {
            URI url = URI.create(target.baseUrl() + protocol.path);
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            headers.setBearerAuth(target.apiKey());
            var body = protocol.request(target, maxOutputTokens, prompt, headers);
            var request = new HttpEntity<>(body, headers);
            JsonNode response = within(callExecutor, deadline,
                    () -> restTemplate.postForObject(url, request, JsonNode.class));
            return protocol.parse(response == null ? NullNode.instance : response,
                    prompt.expectJson());
        } catch (RuntimeException failure) {
            // Provider bodies and exception messages can echo the key or the learner's prompt.
            String summary = failure instanceof RestClientResponseException response
                    ? "Provider answered with HTTP " + response.getStatusCode().value() + "."
                    : AiGateway.PROVIDER_FAILED_ERROR;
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

}
