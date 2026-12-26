package com.example.aichinese.service.ai;

import java.io.EOFException;
import java.io.IOException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeoutException;

import org.apache.catalina.startup.Tomcat;
import org.apache.tomcat.websocket.server.WsSci;
import org.springframework.boot.SpringApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

import com.example.aichinese.AichineseApplication;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.HttpServlet;
import jakarta.websocket.OnError;
import jakarta.websocket.OnMessage;
import jakarta.websocket.OnOpen;
import jakarta.websocket.Session;
import jakarta.websocket.server.ServerEndpoint;

/**
 * Test-only launcher compiled outside the application jar. The normal decoder, WebSocket client,
 * score parser and persistence run unmodified. The assessment service listens on loopback only.
 * No credentials, recordings or signed URLs are sent to a public endpoint.
 */
public class LoopbackVoice {
    public static void main(String[] args) {
        if (!"ai_chinese_learning_e2e".equals(System.getenv("DEMO_DB_NAME"))
                || !Set.of("localhost", "127.0.0.1").contains(System.getenv().getOrDefault("DB_HOST", "localhost"))) {
            throw new IllegalStateException("This fixture requires the local Playwright demo schema.");
        }
        new SpringApplication(AichineseApplication.class, LoopbackVoice.class).run(
                "--spring.profiles.active=demo", "--server.address=127.0.0.1",
                "--app.ai.pronunciation.secret-id=loopback", "--app.ai.pronunciation.secret-key=loopback",
                "--app.ai.pronunciation.soe-app-id=1234567890");
    }

    @Bean
    @Primary
    TencentSoeSocket localAssessment(ObjectMapper mapper) throws Exception {
        Tomcat server = new Tomcat();
        String directory = Files.createDirectories(Path.of("target-e2e", "local-voice")).toAbsolutePath().toString();
        server.setBaseDir(directory);
        server.setPort(0);
        server.getConnector().setProperty("address", "127.0.0.1");
        var context = server.addContext("", directory);
        Tomcat.addServlet(context, "fallback", new HttpServlet() {}).addMapping("/");
        context.addServletContainerInitializer(new WsSci(), Set.of(Assessment.class));
        server.start();
        URI address = URI.create("ws://127.0.0.1:" + server.getConnector().getLocalPort() + "/assessment");
        return new TencentSoeSocket(mapper) {
            @Override
            JsonNode assess(URI ignored, byte[] pcm, boolean recordingMode, int timeoutSeconds)
                    throws InterruptedException, ExecutionException, TimeoutException {
                return super.assess(address, pcm, recordingMode, timeoutSeconds);
            }

            @Override
            public void close() {
                super.close();
                try {
                    server.stop();
                    server.destroy();
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            }
        };
    }

    @ServerEndpoint("/assessment")
    public static class Assessment {
        private boolean audible;
        private int receivedBytes;
        private boolean finalFrame;

        @OnError
        public void failed(Throwable failure) {
            // TencentSoeSocket closes a completed assessment by aborting the WebSocket.
            if (!(finalFrame && failure instanceof EOFException)) {
                throw new IllegalStateException("Unexpected assessment transport failure", failure);
            }
        }

        @OnOpen
        public void start(Session session) throws IOException {
            // Short recordings arrive as a single binary message of up to 60 s, 16 kHz, 16-bit mono.
            session.setMaxBinaryMessageBufferSize(60 * PracticeAudioDecoder.BYTES_PER_SECOND);
            session.getBasicRemote().sendText("{\"code\":0,\"message\":\"success\"}");
        }

        @OnMessage
        public void audio(ByteBuffer pcm) {
            receivedBytes += pcm.remaining();
            while (pcm.hasRemaining() && !audible) audible = pcm.get() != 0;
            pcm.position(pcm.limit());
        }

        @OnMessage
        public void end(String message, Session session) throws IOException {
            if (!message.equals("{\"type\":\"end\"}")) {
                session.getBasicRemote().sendText("{\"code\":4007}");
                return;
            }
            String result;
            if (!audible) {
                result = "{\"PronAccuracy\":-1,\"SuggestedScore\":0}";
            } else if (receivedBytes > 60 * PracticeAudioDecoder.BYTES_PER_SECOND) {
                // A paragraph can have an aggregate assessment without any word-level feedback.
                result = """
                    {"PronAccuracy":84.4,"PronFluency":0.8,"PronCompletion":0.75,"SuggestedScore":79.1}
                    """;
            } else {
                result = """
                    {"PronAccuracy":84.4,"PronFluency":0.8,"PronCompletion":0.75,"SuggestedScore":79.1,
                     "Words":[{"Word":"山","MatchTag":0,"Tone":{"Valid":true,"RefTone":1,"HypothesisTone":4}},
                              {"Word":"好","MatchTag":0,"Tone":{"Valid":true,"RefTone":3,"HypothesisTone":3}}]}
                    """;
            }
            finalFrame = true;
            session.getBasicRemote().sendText("{\"code\":0,\"final\":1,\"result\":" + result + "}");
            session.close();
        }
    }
}
