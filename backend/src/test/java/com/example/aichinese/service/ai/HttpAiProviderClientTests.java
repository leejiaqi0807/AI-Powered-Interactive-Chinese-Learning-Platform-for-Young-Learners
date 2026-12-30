package com.example.aichinese.service.ai;

import static com.example.aichinese.support.StubHttpServer.respond;
import static com.example.aichinese.support.StubHttpServer.respondJson;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.support.StubHttpServer;

/**
 * The HTTP side of a provider call, the same for every protocol. The total deadline: whatever the HTTP client's own
 * connect and read timeouts allow (none at all here), the call ends at the deadline, so the server never answers after
 * the chat stream or the browser gave up. Redirects are not followed, and an oversized answer is refused.
 */
class HttpAiProviderClientTests {

    /** No connect or read timeout of its own. */
    private final RestClient unboundedClient = RestClient.create();
    private final ExecutorService calls = Executors.newVirtualThreadPerTaskExecutor();

    @AfterEach
    void closeExecutor() {
        calls.shutdownNow();
    }

    @Test
    void aCallIsAbandonedAtItsDeadline() throws Exception {
        try (StubHttpServer server = StubHttpServer.stalled("/responses")) {
            assertThatThrownBy(() -> AiProviderClient.within(calls, Duration.ofMillis(250), () -> post(server)))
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
        Thread caller = Thread.currentThread();
        // The stub never answers: it interrupts the caller as soon as the request has arrived.
        try (StubHttpServer server = StubHttpServer.start("/responses", exchange -> caller.interrupt())) {
            try {
                assertThatThrownBy(() -> AiProviderClient.within(calls, Duration.ofSeconds(10), () -> post(server)))
                        .isInstanceOf(ResourceAccessException.class)
                        .hasMessageContaining("interrupted");
                assertThat(caller.isInterrupted()).as("the interrupt is kept for the caller").isTrue();
                // The usage log must not blame the provider for an answer the learner stopped.
                assertThat(ask(server)).isEqualTo(AiProviderResult.failure(AiProviderResult.STOPPED_ERROR));
            } finally {
                Thread.interrupted();
            }
        }
    }

    @Test
    void anAnswerWithinTheDeadlineIsReturned() throws Exception {
        try (StubHttpServer server = StubHttpServer.start("/responses", exchange -> respondJson(exchange, "{\"ok\":1}"))) {
            assertThat(AiProviderClient.within(calls, Duration.ofSeconds(5), () -> post(server))).isEqualTo("{\"ok\":1}");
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
                    respond(exchange, 307, null);
                })) {
            assertThat(ask(server)).isEqualTo(AiProviderResult.failure("Provider answered with HTTP 307."));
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
            assertThat(ask(server)).isEqualTo(AiProviderResult.failure(AiProviderResult.PROVIDER_FAILED_ERROR));
        }
    }

    private String post(StubHttpServer server) {
        return unboundedClient.post().uri(server.baseUrl() + "/responses").body("{}").retrieve().body(String.class);
    }

    /** One question through the real provider client. */
    private static AiProviderResult ask(StubHttpServer server) {
        AiProperties properties = new AiProperties();
        properties.setApiBaseUrl(server.baseUrl());
        properties.setApiKey("test-key");
        return AiTestSupport.generate(properties,
                new AiProviderPrompt("CHAT_TUTOR", "system", "hello", false, List.of(), null));
    }
}
