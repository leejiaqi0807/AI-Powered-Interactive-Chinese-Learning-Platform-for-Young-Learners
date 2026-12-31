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
import com.example.aichinese.observability.Signals;
import com.example.aichinese.service.RequestIdScope;
import com.example.aichinese.support.StubHttpServer;
import com.example.aichinese.util.RequestIdHolder;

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
                    .hasMessageContaining("deadline")
                    .satisfies(failure -> assertThat(Signals.outcome(failure)).isEqualTo("timeout"));
        }
    }

    @Test
    void providerWorkerRestoresThePreviousIdAfterFailureAndAfterAnonymousCalls() throws Exception {
        try (var pool = Executors.newSingleThreadExecutor(); var scope = new RequestIdScope("qa-id")) {
            pool.submit(() -> RequestIdHolder.bind("qa-previous")).get();
            assertThatThrownBy(() -> AiProviderClient.within(pool, Duration.ofSeconds(5), () -> {
                assertThat(RequestIdHolder.get()).isEqualTo("qa-id");
                throw new IllegalArgumentException();
            })).isInstanceOf(IllegalArgumentException.class);
            assertThat(pool.submit(RequestIdHolder::get).get()).isEqualTo("qa-previous");
            try (var detached = new RequestIdScope(null)) {
                assertThat(AiProviderClient.within(pool, Duration.ofSeconds(5), RequestIdHolder::get)).isNull();
            }
            assertThat(pool.submit(RequestIdHolder::get).get()).isEqualTo("qa-previous");
            assertThat(RequestIdHolder.get()).isEqualTo("qa-id");
        }
    }

    @Test
    void anAttemptHasOneOutcomeIncludingHttpRejectionsAndEmptyAnswers() throws Exception {
        long ok = Signals.count("ai", "ok");
        long invalid = Signals.count("ai", "invalid");
        long rejected = Signals.count("ai", "rejected");
        long timeout = Signals.count("ai", "timeout");
        long errors = Signals.count("ai", "error");
        try (var server = StubHttpServer.start("/responses", exchange ->
                respondJson(exchange, AiTestSupport.completedOpenAiResponse("answer", 5)))) {
            assertThat(ask(server).text()).isEqualTo("answer");
        }
        try (var server = StubHttpServer.start("/responses", exchange -> respondJson(exchange, "{}"))) {
            assertThat(ask(server).success()).isFalse();
        }
        try (var server = StubHttpServer.start("/responses", exchange -> respond(exchange, 429, null))) {
            assertThat(ask(server).success()).isFalse();
        }
        try (var server = StubHttpServer.start("/responses", exchange -> respond(exchange, 504, null))) {
            assertThat(ask(server).success()).isFalse();
        }
        assertThat(Signals.count("ai", "ok")).isEqualTo(ok + 1);
        assertThat(Signals.count("ai", "invalid")).isEqualTo(invalid + 1);
        assertThat(Signals.count("ai", "rejected")).isEqualTo(rejected + 1);
        assertThat(Signals.count("ai", "timeout")).isEqualTo(timeout + 1);
        assertThat(Signals.count("ai", "error")).isEqualTo(errors);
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
