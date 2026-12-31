package com.example.aichinese.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.nio.file.Path;
import java.util.List;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentMatchers;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.jdbc.core.JdbcTemplate;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.observability.Signals;
import com.example.aichinese.repository.OperationReceiptRepository;
import com.example.aichinese.repository.RefreshTokenRepository;
import com.example.aichinese.service.TransactionalEmailDispatcher.EmailDeliveryRequested;
import com.example.aichinese.service.admin.ReviewQueueDigestService;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.service.learn.LearnerReminderJobs;

class BackgroundSignalTests {

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void swallowedJobFailuresRemainVisibleAndIndependent(CapturedOutput output) {
        LearnClock clock = mock(LearnClock.class);
        when(clock.dateTimeAt(any())).thenThrow(new IllegalStateException("qa-private-scheduler-data"));
        long goal = Signals.count("job_goal", "error");
        long mistakes = Signals.count("job_mistakes", "error");
        long digest = Signals.count("job_digest", "error");
        new LearnerReminderJobs(null, null, null, null, clock).runIfDue();
        new ReviewQueueDigestService(null, null, null, null, null, clock).sendIfDue();
        assertThat(Signals.count("job_goal", "error")).isEqualTo(goal + 1);
        assertThat(Signals.count("job_mistakes", "error")).isEqualTo(mistakes + 1);
        assertThat(Signals.count("job_digest", "error")).isEqualTo(digest + 1);
        assertThat(output).doesNotContain("qa-private-scheduler-data");
    }

    @Test
    void partialCleanupFailureDoesNotHideOrBlockTheOtherBatch() {
        var tokens = mock(RefreshTokenRepository.class);
        var receipts = mock(OperationReceiptRepository.class);
        var tx = mock(TransactionRunner.class);
        when(tx.writeReadCommitted(ArgumentMatchers.<Supplier<Integer>>any()))
                .thenAnswer(call -> call.<Supplier<Integer>>getArgument(0).get());
        when(tokens.lockEnded(any(), eq(500))).thenThrow(new IllegalStateException());
        when(receipts.lockOlderThan(30, 500)).thenReturn(List.of("operation"));
        long errors = Signals.count("job_cleanup", "error");
        long ok = Signals.count("job_cleanup", "ok");
        new ExpiredRecordCleanup(tokens, receipts, tx, mock(JdbcTemplate.class)).run();
        verify(receipts).deleteAllByIdInBatch(List.of("operation"));
        assertThat(Signals.count("job_cleanup", "error")).isEqualTo(errors + 1);
        assertThat(Signals.count("job_cleanup", "ok")).isEqualTo(ok);
    }

    @Test
    void erasureDistinguishesRefusalQueryFailureAndEmptyQueue(@TempDir Path folder) {
        JdbcTemplate db = mock(JdbcTemplate.class);
        var storage = new UploadProperties();
        storage.setDirectory(folder.toString());
        var erasure = new PendingSupportErasure(db, storage);
        when(db.queryForList(anyString(), eq(String.class))).thenReturn(List.of("not-a-managed-key"))
                .thenThrow(new IllegalStateException()).thenReturn(List.of());
        long errors = Signals.count("job_erasure", "error");
        long ok = Signals.count("job_erasure", "ok");
        erasure.reconcile();
        verify(db).update(org.mockito.ArgumentMatchers.startsWith("UPDATE pending_support_erasure"), eq("not-a-managed-key"));
        assertThatThrownBy(erasure::reconcile).isInstanceOf(IllegalStateException.class);
        erasure.reconcile();
        assertThat(Signals.count("job_erasure", "error")).isEqualTo(errors + 2);
        assertThat(Signals.count("job_erasure", "ok")).isEqualTo(ok + 1);
    }

    @Test
    void deniedReservationIsNotAnSmtpAttempt() {
        OutboundCostGuard guard = mock(OutboundCostGuard.class);
        var permit = mock(OutboundCostGuard.Permit.class);
        when(guard.mail(anyString(), anyString(), anyString())).thenReturn(permit);
        EmailService sender = mock(EmailService.class);
        var dispatch = new TransactionalEmailDispatcher(null, sender, guard, null);
        long rejected = Signals.count("mail_dispatch", "rejected");
        long sent = Signals.count("mail", "ok");
        long errors = Signals.count("mail", "error");
        dispatch.deliver(new EmailDeliveryRequested("test@example.invalid", "subject", "body"));
        verifyNoInteractions(sender);
        verify(permit).close();
        assertThat(Signals.count("mail_dispatch", "rejected")).isEqualTo(rejected + 1);
        assertThat(Signals.count("mail", "ok")).isEqualTo(sent);
        assertThat(Signals.count("mail", "error")).isEqualTo(errors);
    }
}
