package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.IntStream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Pageable;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import com.example.aichinese.dto.ai.AiChatRequest;
import com.example.aichinese.dto.ai.AiChatResponse;
import com.example.aichinese.dto.ai.AiReportSnapshot;
import com.example.aichinese.entity.AiChatMessage;
import com.example.aichinese.entity.AiChatSession;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiChatSenderRole;
import com.example.aichinese.repository.AiChatMessageRepository;
import com.example.aichinese.repository.AiChatSessionRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.TransactionRunner;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.ai.AiExecutionResult;
import com.example.aichinese.service.ai.AiGateway;
import com.example.aichinese.service.ai.AiService;
import com.example.aichinese.service.classes.LessonEditorService;
import com.example.aichinese.support.ApiIntegrationTest;

/** Real database writes with a local provider stub: a retained turn must remain a question/answer pair. */
class AiChatPersistenceTests extends ApiIntegrationTest {

    @Autowired
    private AiChatSessionRepository sessions;

    @Autowired
    private AiChatMessageRepository messages;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private CurrentAccount currentAccount;

    private AiChatMessageRepository messageWrites;
    private AiGateway gateway;
    private AiService service;
    private User student;
    private SecurityUserDetails principal;

    @BeforeEach
    void prepareChat() throws Exception {
        String email = uniqueEmail("chat-persistence");
        api.registerStudentAccount(email);
        student = user(email);
        principal = signedIn(student);
        gateway = mock(AiGateway.class);
        messageWrites = mock(AiChatMessageRepository.class, delegatesTo(messages));
        service = new AiService(
                currentAccount, gateway, sessions, messageWrites, mock(LessonEditorService.class),
                new TransactionRunner(transactionManager));
        when(gateway.execute(any())).thenAnswer(invocation -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            return AiExecutionResult.success("A Mandarin answer");
        });
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void failedAnswerWriteDoesNotLeaveAnOrphanQuestionOrNewSession(boolean existingSession) {
        Long sessionId = existingSession ? newSession().getId() : null;
        long sessionCount = sessions.count();
        long messageCount = messages.count();
        doAnswer(invocation -> {
            AiChatMessage message = invocation.getArgument(0);
            if (message.getSenderRole() == AiChatSenderRole.ASSISTANT) {
                throw new IllegalStateException("Simulated answer write failure");
            }
            return messages.save(message);
        }).when(messageWrites).save(any(AiChatMessage.class));

        assertThatThrownBy(() -> completeTurn(
                new AiChatRequest("How do I say hello?", "en", sessionId)))
                .isInstanceOf(IllegalStateException.class).hasMessage("Simulated answer write failure");

        assertThat(messages.count()).as("failed turns retain no question").isEqualTo(messageCount);
        assertThat(sessions.count()).as("failed first turns retain no empty session").isEqualTo(sessionCount);
    }

    /** Both the provider wait and the database writes can outlast the stream. Neither may leave a partial turn. */
    @ParameterizedTest
    @CsvSource({"false,false", "true,false", "false,true", "true,true"})
    void cancelledStreamDoesNotKeepTheTurn(boolean existingSession, boolean duringSave) {
        Long sessionId = existingSession ? newSession().getId() : null;
        long sessionCount = sessions.count();
        long messageCount = messages.count();
        if (duringSave) {
            doAnswer(invocation -> {
                AiChatMessage message = messages.save(invocation.getArgument(0));
                if (message.getSenderRole() == AiChatSenderRole.ASSISTANT) {
                    Thread.currentThread().interrupt();
                }
                return message;
            }).when(messageWrites).save(any(AiChatMessage.class));
        } else {
            when(gateway.execute(any())).thenAnswer(invocation -> {
                Thread.currentThread().interrupt();
                return AiExecutionResult.success("A late answer");
            });
        }

        try (var worker = Executors.newSingleThreadExecutor()) {
            var turn = worker.submit(() -> completeTurn(new AiChatRequest("How do I say hello?", "en", sessionId)));
            assertThatThrownBy(() -> turn.get(5, TimeUnit.SECONDS))
                    .hasCauseInstanceOf(IllegalStateException.class);
        }
        assertThat(messages.count()).isEqualTo(messageCount);
        assertThat(sessions.count()).isEqualTo(sessionCount);
    }

    @Test
    void simultaneousTurnsKeepEachAnswerNextToItsOwnQuestion() throws Exception {
        AiChatSession session = newSession();
        when(gateway.execute(any())).thenAnswer(invocation -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            AiGateway.AiCall<?> call = invocation.getArgument(0);
            boolean first = call.userPrompt().contains("first question");
            return AiExecutionResult.success(first ? "first answer" : "second answer");
        });
        var firstAnswerId = new AtomicReference<Long>();
        var secondAnswer = withRowLock(jdbc, "users", pause -> {
            doAnswer(invocation -> {
                AiChatMessage message = messages.save(invocation.getArgument(0));
                if (message.getMessageText().equals("first question")) {
                    pause.run();
                }
                return message;
            }).when(messageWrites).save(any(AiChatMessage.class));
            firstAnswerId.set(completeTurn(new AiChatRequest("first question", "en", session.getId())).chatMessageId());
        }, () -> completeTurn(new AiChatRequest("second question", "en", session.getId())));
        assertThat(savedTurn(firstAnswerId.get())).isEqualTo(new AiReportSnapshot("first question", "first answer"));
        assertThat(savedTurn(secondAnswer.chatMessageId()))
                .isEqualTo(new AiReportSnapshot("second question", "second answer"));
        assertThat(messages.findBySessionIdOrderByIdDesc(session.getId(), Pageable.unpaged())).hasSize(4);
    }

    @Test
    void contactDetailsAreRedactedBeforeTheChatOrHistoryLengthLimit() {
        String prefix = "字".repeat(1995) + " ";
        String contact = "mei\u200B@example.com";
        when(gateway.execute(any())).thenReturn(AiExecutionResult.success(prefix + contact));

        var reply = completeTurn(new AiChatRequest("Write a long reply", "en", null));
        assertThat(reply.aiResponse()).isEqualTo(prefix + "[EMAIL]");
        var saved = messages.findById(reply.chatMessageId()).orElseThrow();
        assertThat(saved.getMessageText()).isEqualTo(reply.aiResponse());

        // Old replies can still have contact details spanning the history limit.
        AiChatSession old = newSession();
        AiChatMessage message = new AiChatMessage();
        message.setSession(old);
        message.setSenderRole(AiChatSenderRole.ASSISTANT);
        message.setMessageText(prefix + contact);
        messages.save(message);
        var prepared = service.prepareChat(principal, new AiChatRequest("Continue", "en", old.getId()));
        assertThat(prepared.history()).singleElement().satisfies(turn ->
                assertThat(turn.content()).startsWith(prefix).doesNotContain("mei"));
        var retained = service.savedAnswers(principal, 0, 1).items().getFirst();
        assertThat(retained.question()).isNull();
        assertThat(retained.answer()).isEqualTo(prefix + "[EMAIL]");
        assertThat(retained.toString()).doesNotContain("字", "mei");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void historyLimitKeepsTheLatestTurnsWhenTimestampsTieOrGoBackwards(boolean clockMovesBack) {
        AiChatSession session = newSession();
        LocalDateTime sameInstant = LocalDateTime.of(2026, 1, 1, 12, 0);
        List<AiChatMessage> history = IntStream.range(0, 24).mapToObj(index -> {
            AiChatMessage message = new AiChatMessage();
            message.setSession(session);
            message.setSenderRole(index % 2 == 0 ? AiChatSenderRole.USER : AiChatSenderRole.ASSISTANT);
            message.setMessageText("turn " + index);
            message.setCreatedAt(clockMovesBack ? sameInstant.minusSeconds(index) : sameInstant);
            return message;
        }).toList();
        messages.saveAll(history);

        completeTurn(new AiChatRequest("Next question", "en", session.getId()));

        ArgumentCaptor<AiGateway.AiCall<String>> sent = ArgumentCaptor.captor();
        verify(gateway).execute(sent.capture());
        List<String> expected = IntStream.range(4, 24).mapToObj(index -> "turn " + index).toList();
        assertThat(sent.getValue().history()).extracting(turn -> turn.content()).containsExactlyElementsOf(expected);
    }

    private AiChatResponse completeTurn(AiChatRequest request) {
        return service.completeChat(principal, service.prepareChat(principal, request));
    }

    private AiChatSession newSession() {
        AiChatSession session = new AiChatSession();
        session.setUser(student);
        return sessions.save(session);
    }

    /** The answer with the question before it, as an AI report finds them. */
    private AiReportSnapshot savedTurn(Long answerId) {
        return messages.findReportTurn(student.getId(), answerId).orElseThrow();
    }
}
