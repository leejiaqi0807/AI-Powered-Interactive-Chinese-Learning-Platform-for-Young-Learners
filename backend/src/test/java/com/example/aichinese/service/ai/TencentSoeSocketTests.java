package com.example.aichinese.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Set;
import java.util.concurrent.ExecutionException;

import org.apache.catalina.startup.Tomcat;
import org.apache.tomcat.websocket.server.WsSci;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.HttpServlet;
import jakarta.websocket.OnMessage;
import jakarta.websocket.OnOpen;
import jakarta.websocket.Session;
import jakarta.websocket.server.ServerEndpoint;

class TencentSoeSocketTests {

    private static final byte[] SMALL_PCM = { 1, 2, 3, 4 };
    private static final byte[] MULTI_FRAME_PCM = buildMultiFramePcm();

    @TempDir
    static Path serverDirectory;

    private static Tomcat server;
    private static TencentSoeSocket client;
    private static String endpointUrl;

    @BeforeAll
    static void startServer() throws Exception {
        Tomcat tomcat = new Tomcat();
        tomcat.setPort(0);
        tomcat.setBaseDir(serverDirectory.toString());
        tomcat.getConnector().setProperty("address", "127.0.0.1");
        var context = tomcat.addContext("", serverDirectory.toString());
        Tomcat.addServlet(context, "fallback", new HttpServlet() {}).addMapping("/");
        context.addServletContainerInitializer(new WsSci(), Set.of(RecordingEndpoint.class));
        server = tomcat;
        tomcat.start();
        client = new TencentSoeSocket(new ObjectMapper());
        endpointUrl = "ws://127.0.0.1:" + tomcat.getConnector().getLocalPort() + "/oral-evaluation";
    }

    @AfterAll
    static void stopServer() throws Exception {
        try {
            if (client != null) {
                client.close();
            }
        } finally {
            if (server != null) {
                try {
                    server.stop();
                } finally {
                    server.destroy();
                }
            }
        }
    }

    @Test
    void closingAnUnusedClientPreventsLaterConnections() {
        var unused = new TencentSoeSocket(new ObjectMapper());
        unused.close();
        assertThatThrownBy(() -> unused.assess(URI.create(endpointUrl), SMALL_PCM, true, 5))
                .isInstanceOf(ExecutionException.class)
                .hasCauseInstanceOf(IOException.class);
    }

    @Test
    void readsTheFinalAggregateAfterSendingRawPcmAndTheEndFrame() throws Exception {
        var result = client.assess(URI.create(endpointUrl), SMALL_PCM, true, 5);

        assertThat(result.path("SuggestedScore").asInt()).isEqualTo(84);
    }

    @Test
    void readsOnlyTheActualFinalAndAggregateMarkers() throws Exception {
        var result = client.assess(URI.create(endpointUrl + "?nonterminal-values"), SMALL_PCM, true, 5);
        assertThat(result.path("SuggestedScore").asInt()).isEqualTo(84);
    }

    @Test
    void acceptsAStringEncodedAggregate() throws Exception {
        var result = client.assess(URI.create(endpointUrl + "?embedded"), SMALL_PCM, true, 5);
        assertThat(result.path("SuggestedScore").asInt()).isEqualTo(65);
    }

    @Test
    void rejectsUnauthorizedHandshake() {
        assertThatThrownBy(() -> client.assess(URI.create(endpointUrl + "?unauthorized"), SMALL_PCM, true, 5))
                .isInstanceOf(ExecutionException.class)
                .cause()
                .isInstanceOfSatisfying(TencentSoeSocket.ServiceFailure.class,
                        failure -> assertThat(failure.code()).isEqualTo(4002));
    }

    @Test
    void streamsMultiFrameAudioAndReadsAggregate() throws Exception {
        var streamed = client.assess(URI.create(endpointUrl + "?stream-ok"), MULTI_FRAME_PCM, false, 5);

        assertThat(streamed.path("SuggestedScore").asInt()).isEqualTo(91);
    }

    @Test
    void reportsMidStreamServiceFailure() {
        assertThatThrownBy(() -> client.assess(URI.create(endpointUrl + "?mid-stream-error"), MULTI_FRAME_PCM, false, 5))
                .isInstanceOf(ExecutionException.class)
                .cause()
                .isInstanceOfSatisfying(TencentSoeSocket.ServiceFailure.class,
                        failure -> assertThat(failure.code()).isEqualTo(4002));
    }

    @ParameterizedTest
    @ValueSource(strings = { "closed_early", "missing_aggregate", "invalid_json", "missing_code", "invalid_code" })
    void rejectsProtocolViolations(String failureReason) {
        assertThatThrownBy(() -> client.assess(URI.create(endpointUrl + "?" + failureReason), SMALL_PCM, true, 5))
                .isInstanceOf(ExecutionException.class)
                .cause()
                .isInstanceOfSatisfying(TencentSoeSocket.ProtocolFailure.class,
                        failure -> assertThat(failure.reason()).isEqualTo(failureReason));
    }

    @ParameterizedTest
    @ValueSource(strings = { "duplicate_score", "trailing_frame", "duplicate_embedded_score" })
    void refusesAmbiguousScores(String mode) {
        assertThatThrownBy(() -> client.assess(URI.create(endpointUrl + "?" + mode), SMALL_PCM, true, 5))
                .isInstanceOf(ExecutionException.class)
                .cause()
                .isInstanceOfSatisfying(TencentSoeSocket.ProtocolFailure.class,
                        failure -> assertThat(failure.reason()).isEqualTo("invalid_json"));
    }

    private static byte[] buildMultiFramePcm() {
        byte[] pcm = new byte[4_096];
        for (int i = 0; i < pcm.length; i++) {
            pcm[i] = (byte) (i % 127);
        }
        return pcm;
    }

    @ServerEndpoint("/oral-evaluation")
    public static class RecordingEndpoint {
        private final ByteArrayOutputStream received = new ByteArrayOutputStream();
        private int binaryMessages;
        private String mode;

        @OnOpen
        public void opened(Session session) throws IOException {
            mode = session.getQueryString();
            if ("unauthorized".equals(mode)) {
                session.getBasicRemote().sendText("{\"code\":4002}");
            } else {
                session.getBasicRemote().sendText("{\"code\":0,\"message\":\"success\"}");
            }
        }

        @OnMessage
        public void audio(ByteBuffer pcm, Session session) throws IOException {
            binaryMessages++;
            byte[] chunk = new byte[pcm.remaining()];
            pcm.get(chunk);
            received.write(chunk);
            if ("mid-stream-error".equals(mode)) {
                session.getBasicRemote().sendText("{\"code\":4002}");
                session.close();
            }
        }

        @OnMessage
        public void text(String message, Session session) throws IOException {
            if (!message.equals("{\"type\":\"end\"}")) {
                session.getBasicRemote().sendText("{\"code\":4007}");
                return;
            }
            switch (mode == null ? "" : mode) {
                case "closed_early" -> session.close();
                case "missing_aggregate" -> session.getBasicRemote().sendText("{\"code\":0,\"final\":1}");
                case "invalid_code" -> session.getBasicRemote().sendText(
                        "{\"code\":4294967296,\"final\":1,\"result\":{\"SuggestedScore\":55}}");
                case "nonterminal-values" -> {
                    session.getBasicRemote().sendText("{\"code\":0,\"final\":4294967297,\"result\":{\"SentenceId\":2,\"SuggestedScore\":21}}");
                    session.getBasicRemote().sendText("{\"code\":0,\"result\":{\"SentenceId\":-1,\"SuggestedScore\":84}}");
                    session.getBasicRemote().sendText("{\"code\":0,\"result\":{\"SentenceId\":4294967295,\"SuggestedScore\":31}}");
                    session.getBasicRemote().sendText("{\"code\":0,\"final\":1}");
                }
                case "invalid_json" -> session.getBasicRemote().sendText("not-json");
                case "duplicate_score" -> session.getBasicRemote().sendText(
                        "{\"code\":0,\"final\":1,\"result\":{\"SuggestedScore\":42,\"SuggestedScore\":99}}");
                case "trailing_frame" -> session.getBasicRemote().sendText(
                        "{\"code\":0,\"final\":1,\"result\":{\"SuggestedScore\":42}} {\"code\":4007}");
                case "embedded" -> session.getBasicRemote().sendText(
                        "{\"code\":0,\"final\":1,\"result\":\"{\\\"SuggestedScore\\\":65}\"}");
                case "duplicate_embedded_score" -> session.getBasicRemote().sendText(
                        "{\"code\":0,\"final\":1,\"result\":\"{\\\"SuggestedScore\\\":42,\\\"SuggestedScore\\\":99}\"}");
                case "missing_code" -> session.getBasicRemote().sendText("{\"final\":1}");
                case "stream-ok" -> {
                    if (binaryMessages <= 1 || !Arrays.equals(received.toByteArray(), MULTI_FRAME_PCM)) {
                        session.getBasicRemote().sendText("{\"code\":4007}");
                        return;
                    }
                    session.getBasicRemote().sendText(
                            "{\"code\":0,\"result\":{\"SentenceId\":-1,\"SuggestedScore\":91},\"final\":1}");
                }
                default -> {
                    if (binaryMessages != 1 || !Arrays.equals(received.toByteArray(), SMALL_PCM)) {
                        session.getBasicRemote().sendText("{\"code\":4007}");
                        return;
                    }
                    session.getBasicRemote().sendText("{\"code\":0,\"result\":{\"SentenceId\":0,\"SuggestedScore\":42}}");
                    session.getBasicRemote().sendText("{\"code\":0,\"result\":{\"SentenceId\":-1,", false);
                    session.getBasicRemote().sendText("\"SuggestedScore\":84}}", true);
                    session.getBasicRemote().sendText("{\"code\":0,\"final\":1}");
                }
            }
        }
    }
}
