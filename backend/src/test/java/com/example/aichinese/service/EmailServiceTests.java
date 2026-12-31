package com.example.aichinese.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

import com.example.aichinese.observability.Signals;
import com.example.aichinese.util.ExceptionLogUtils;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;

/** Unit coverage for {@code SmtpEmailService}. */
@ExtendWith(OutputCaptureExtension.class)
class EmailServiceTests {

    private static final String STUDENT_EMAIL = "student@example.com";
    private static final String FROM_ADDRESS = "no-reply@example.com";
    private static final String WELCOME_SUBJECT = "Welcome";
    private static final String WELCOME_BODY = "Hello from MandarinSpark";

    @Test
    void smtpEmailServiceSendsPlainTextMessageThroughJavaMailSender() {
        JavaMailSender mailSender = mock(JavaMailSender.class);
        SmtpEmailService service = smtpEmailService(mailSender);

        long before = Signals.count("mail", "ok");
        assertThat(service.sendEmail(STUDENT_EMAIL, WELCOME_SUBJECT, WELCOME_BODY)).isTrue();
        assertThat(Signals.count("mail", "ok")).isEqualTo(before + 1);

        ArgumentCaptor<SimpleMailMessage> messageCaptor = ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mailSender).send(messageCaptor.capture());
        SimpleMailMessage message = messageCaptor.getValue();
        assertThat(message.getTo()).containsExactly(STUDENT_EMAIL);
        assertThat(message.getFrom()).isEqualTo(FROM_ADDRESS);
        assertThat(message.getSubject()).isEqualTo(WELCOME_SUBJECT);
        assertThat(message.getText()).isEqualTo(WELCOME_BODY);
    }

    @Test
    void smtpEmailServiceLogsSendFailuresWithoutWarnStackTrace(CapturedOutput output) {
        JavaMailSender mailSender = mock(JavaMailSender.class);
        // A password-reset send can fail with the address and credentials in the provider's message.
        var failure = new RuntimeException("SMTP copied private support text for " + STUDENT_EMAIL
                + " password=secret reset_token=raw-token Authorization: Bearer raw-bearer");
        doThrow(failure).when(mailSender).send(any(SimpleMailMessage.class));
        SmtpEmailService service = smtpEmailService(mailSender);

        long before = Signals.count("mail", "error");
        assertThatCode(() -> service.sendEmail(STUDENT_EMAIL, WELCOME_SUBJECT, WELCOME_BODY))
                .doesNotThrowAnyException();

        assertThat(Signals.count("mail", "error")).isEqualTo(before + 1);
        assertThat(ExceptionLogUtils.safeSummary(failure))
                .contains("password=[REDACTED]", "reset_token=[REDACTED]", "Authorization: [REDACTED]")
                .doesNotContain("password=secret", "raw-token", "raw-bearer", STUDENT_EMAIL);
        assertThat(output).contains("Email sending failed", "RuntimeException")
                .doesNotContain("private support text")
                .doesNotContain("password=secret", "raw-token", "raw-bearer", STUDENT_EMAIL, "at com.example.aichinese");
    }

    @Test
    void deliveryFailureRedactsMailboxesCopiedFromFormattedText(CapturedOutput output) {
        JavaMailSender sender = mock(JavaMailSender.class);
        var failure = new RuntimeException("Delivery to first\u00adlast@school.example failed");
        doThrow(failure).when(sender).send(any(SimpleMailMessage.class));

        assertThat(smtpEmailService(sender).sendEmail(STUDENT_EMAIL, WELCOME_SUBJECT, WELCOME_BODY)).isFalse();
        assertThat(ExceptionLogUtils.safeSummary(failure)).contains("Delivery to [REDACTED] failed")
                .doesNotContain("school.example");
        assertThat(output).contains("Email sending failed").doesNotContain("Delivery to", "school.example");
    }

    @Test
    void debugDiagnosticsKeepTheFailingFrameWithoutPrintingPrivateMessages(CapturedOutput output) {
        JavaMailSender sender = mock(JavaMailSender.class);
        var providerFailure = new IllegalStateException("private transport detail for " + STUDENT_EMAIL);
        doThrow(new RuntimeException("SMTP password=test-password", providerFailure))
                .when(sender).send(any(SimpleMailMessage.class));
        Logger logger = (Logger) LoggerFactory.getLogger(SmtpEmailService.class);
        Level previousLevel = logger.getLevel();
        try {
            logger.setLevel(Level.DEBUG);
            smtpEmailService(sender).sendEmail(STUDENT_EMAIL, WELCOME_SUBJECT, WELCOME_BODY);
        } finally {
            logger.setLevel(previousLevel);
        }

        assertThat(output).contains("Failure origin java.lang.IllegalStateException", "EmailServiceTests.java")
                .doesNotContain("test-password", "private transport detail", STUDENT_EMAIL);
    }

    private static SmtpEmailService smtpEmailService(JavaMailSender mailSender) {
        return new SmtpEmailService(mailSender, FROM_ADDRESS);
    }
}
