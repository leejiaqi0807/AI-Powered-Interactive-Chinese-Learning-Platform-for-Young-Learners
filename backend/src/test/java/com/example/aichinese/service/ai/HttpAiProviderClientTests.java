package com.example.aichinese.service.ai;

import static com.example.aichinese.support.StubHttpServer.respondJson;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.support.StubHttpServer;

/**
 * The total deadline of one provider call: whatever the HTTP client's own connect and read timeouts allow (none at
 * all here), the call ends at the deadline, so the server never answers after the chat stream or the browser gave up.
 */
class HttpAiProviderClientTests {

    /** No connect or read timeout of its own. */
    private final RestTemplate unboundedClient = new RestTemplate();
    private final ExecutorService calls = Executors.newVirtualThreadPerTaskExecutor();

    @AfterEach
    void closeExecutor() {
        calls.shutdownNow();
    }

    @Test
    void aCallIsAbandonedAtItsDeadline() throws Exception {
        CountDownLatch releaseServer = new CountDownLatch(1);
        try (StubHttpServer server = blockedResponses(null, releaseServer);
                AutoCloseable release = releaseServer::countDown) {
            assertThatThrownBy(() -> AiProviderClient.within(calls, Duration.ofMillis(250),
                    () -> unboundedClient.postForObject(server.baseUrl() + "/responses", "{}", String.class)))
                    .isInstanceOf(ResourceAccessException.class)
                    .hasMessageContaining("deadline");
        }
    }

    @Test
    void aCallerAlreadyInterruptedDoesNotSubmitAnHttpRequest() {
        ExecutorService executor = mock(ExecutorService.class);
        Thread.currentThread().interrupt();
        try {
            assertThatThrownBy(() -> AiProviderClient.within(executor, Duration.ofSeconds(5), () -> "unused"))
                    .isInstanceOf(ResourceAccessException.class).hasMessageContaining("interrupted");
            assertThat(Thread.currentThread().isInterrupted()).isTrue();
        } finally {
            Thread.interrupted();
        }
        verifyNoInteractions(executor);
    }

    /** An interrupted caller (the stream closed) stops waiting at once instead of at the deadline. */
    @Test
    void anInterruptedCallerStopsWaitingAtOnce() throws Exception {
        CountDownLatch requestReceived = new CountDownLatch(1);
        CountDownLatch releaseServer = new CountDownLatch(1);
        try (StubHttpServer server = blockedResponses(requestReceived, releaseServer)) {
            Thread caller = Thread.currentThread();
            Thread interrupter = Thread.ofVirtual().start(() -> {
                try {
                    if (requestReceived.await(5, TimeUnit.SECONDS)) {
                        caller.interrupt();
                    }
                } catch (InterruptedException ignored) {
                    // Interrupted during cleanup if the call ended early.
                }
            });
            try {
                assertThatThrownBy(() -> AiProviderClient.within(calls, Duration.ofSeconds(10),
                    () -> unboundedClient.postForObject(server.baseUrl() + "/responses", "{}", String.class)))
                        .isInstanceOf(ResourceAccessException.class)
                        .hasMessageContaining("interrupted");
                assertThat(Thread.currentThread().isInterrupted()).as("the interrupt is kept for the caller").isTrue();
                // The usage log must not blame the provider for an answer the learner stopped.
                AiProperties props = new AiProperties();
                props.setApiBaseUrl(server.baseUrl());
                props.setApiKey("test-key");
                assertThat(AiTestSupport.generate(props,
                        new AiProviderPrompt("CHAT_TUTOR", "system", "hello", false, List.of(), null)))
                        .isEqualTo(AiProviderResult.failure(AiProviderResult.STOPPED_ERROR));
            } finally {
                releaseServer.countDown();
                interrupter.interrupt();
                Thread.interrupted();
                try {
                    interrupter.join();
                } finally {
                    Thread.interrupted();
                }
            }
        }
    }

    @Test
    void anAnswerWithinTheDeadlineIsReturned() throws Exception {
        try (StubHttpServer server = StubHttpServer.start("/responses", exchange -> respondJson(exchange, "{\"ok\":1}"))) {
            assertThat(AiProviderClient.within(calls, Duration.ofSeconds(5),
                    () -> unboundedClient.postForObject(server.baseUrl() + "/responses", "{}", String.class)))
                    .isEqualTo("{\"ok\":1}");
        }
    }

    @Test
    void redirectsAreNotFollowedSoBearerCredentialsCannotLeak() throws Exception {
        AtomicBoolean redirectedHit = new AtomicBoolean();
        try (StubHttpServer target = StubHttpServer.start("/leaked", exchange -> {
                    redirectedHit.set(true);
                    respondJson(exchange, "{\"output_text\":\"leaked\"}");
                });
                StubHttpServer server = StubHttpServer.start("/responses", exchange -> {
                    exchange.getResponseHeaders().add("Location", target.baseUrl() + "/leaked");
                    exchange.sendResponseHeaders(307, -1);
                    exchange.close();
                })) {
            AiProperties props = new AiProperties();
            props.setEnableRealProvider(true);
            props.setApiBaseUrl(server.baseUrl());
            props.setApiKey("sk-secret-do-not-forward");
            props.setModelName("gpt-test");
            props.setTimeoutSeconds(5);

            AiProviderResult result = AiTestSupport.generate(props,
                    new AiProviderPrompt("CHAT_TUTOR", "system", "hello", false, List.of(), null));
            assertThat(result.success()).isFalse();
            assertThat(result.errorSummary()).isEqualTo("Provider answered with HTTP 307.");
            assertThat(redirectedHit).isFalse();
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void oversizedJsonIsRejectedEvenWhenTheLengthIsUnknown(boolean chunked) throws Exception {
        String prefix = """
                {"output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}],"extra":"
                """.strip();
        byte[] bytes = (prefix + "x".repeat(1024 * 1024) + "\"}").getBytes(StandardCharsets.UTF_8);
        try (StubHttpServer server = StubHttpServer.start("/responses", exchange -> {
            try (exchange) {
                StubHttpServer.requestBody(exchange);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, chunked ? 0 : bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        })) {
            AiProperties props = new AiProperties();
            props.setApiBaseUrl(server.baseUrl());
            props.setApiKey("test-key");
            AiProviderResult result = AiTestSupport.generate(props,
                    new AiProviderPrompt("CHAT_TUTOR", "system", "hello", false, List.of(), null));
            assertThat(result).isEqualTo(AiProviderResult.failure(AiProviderResult.PROVIDER_FAILED_ERROR));
        }
    }

    private static StubHttpServer blockedResponses(CountDownLatch requestReceived, CountDownLatch releaseServer)
            throws IOException {
        return StubHttpServer.start("/responses", exchange -> {
            if (requestReceived != null) {
                requestReceived.countDown();
            }
            try {
                releaseServer.await(10, TimeUnit.SECONDS);
                respondJson(exchange, "{\"late\":true}");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            } catch (IOException ignored) {
                // The client has already given up.
            }
        });
    }
}
