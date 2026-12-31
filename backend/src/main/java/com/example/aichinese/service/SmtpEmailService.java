package com.example.aichinese.service;

import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

import com.example.aichinese.observability.Signals;
import com.example.aichinese.util.ExceptionLogUtils;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@Slf4j
@RequiredArgsConstructor
public class SmtpEmailService implements EmailService {

    private final JavaMailSender mailSender;
    private final String from;

    @Override
    public boolean sendEmail(String recipientEmail, String subject, String body) {
        long started = Signals.begin("mail");
        String outcome = "error";
        try {
            SimpleMailMessage message = new SimpleMailMessage();
            message.setTo(recipientEmail);
            message.setFrom(from);
            message.setSubject(subject);
            message.setText(body);
            mailSender.send(message);
            outcome = "ok";
            return true;
        } catch (Exception exception) {
            outcome = Signals.outcome(exception);
            // Provider diagnostics can echo the entire message, including links and private support replies.
            log.warn("Email sending failed ({})", exception.getClass().getSimpleName());
            ExceptionLogUtils.debugOrigin(log, exception);
            return false;
        } finally {
            Signals.end("mail", started, outcome);
        }
    }
}
