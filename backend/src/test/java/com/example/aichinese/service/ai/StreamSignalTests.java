package com.example.aichinese.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.ai.AiChatResponse;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.observability.Signals;
import com.example.aichinese.service.RequestIdScope;
import com.example.aichinese.util.RequestIdHolder;

class StreamSignalTests {
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void streamingRejectionAndEachAcceptedWorkerAreCountedExactlyOnce(CapturedOutput output) throws Exception {
        var ai = mock(AiService.class);
        var runner = new AiChatStreamRunner(ai);
        var user = new User();
        user.setId(918273645L);
        var turn = new AiService.PreparedChat(user, "en", "qa-private-text", null, List.of());
        var ready = new CountDownLatch(3);
        var release = new CountDownLatch(1);
        var ids = new ConcurrentLinkedQueue<String>();
        when(ai.completeChat(null, turn)).thenAnswer(call -> {
            String id = RequestIdHolder.currentOrDash();
            ids.add(id);
            ready.countDown();
            if (!release.await(10, TimeUnit.SECONDS)) throw new IllegalStateException();
            if ("qa-failure".equals(id)) throw new IllegalStateException("qa-private-text");
            return new AiChatResponse(1L, 1L, "reply",
                    "qa-success".equals(id) ? AiRequestStatus.SUCCESS : AiRequestStatus.UNAVAILABLE);
        });
        long ok = Signals.count("ai_stream", "ok");
        long unavailable = Signals.count("ai_stream", "unavailable");
        long failed = Signals.count("ai_stream", "error");
        long rejected = Signals.count("ai_stream", "rejected");
        long upstream = Signals.count("ai", "ok");
        try {
            for (String id : List.of("qa-success", "qa-unavailable", "qa-failure")) {
                try (var scope = new RequestIdScope(id)) {
                    runner.stream(null, turn);
                }
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> runner.stream(null, turn)).isInstanceOfSatisfying(
                    ResponseStatusException.class, problem -> assertThat(problem.getStatusCode().value()).isEqualTo(429));
            release.countDown();
            // Wait for the actual workers and heartbeats to finish, without guessing the duration of a stream.
            var pool = (ExecutorService) ReflectionTestUtils.getField(runner, "streamExecutor");
            pool.shutdown();
            assertThat(pool.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        } finally {
            release.countDown();
            runner.shutdown();
        }
        assertThat(ids).containsExactlyInAnyOrder("qa-success", "qa-unavailable", "qa-failure");
        assertThat(Signals.count("ai_stream", "ok")).isEqualTo(ok + 1);
        assertThat(Signals.count("ai_stream", "unavailable")).isEqualTo(unavailable + 1);
        assertThat(Signals.count("ai_stream", "error")).isEqualTo(failed + 1);
        assertThat(Signals.count("ai_stream", "rejected")).isEqualTo(rejected + 1);
        assertThat(Signals.count("ai", "ok")).isEqualTo(upstream);
        assertThat(output).doesNotContain("qa-private-text", "918273645");
    }
}
