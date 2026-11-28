package com.example.aichinese.support;

import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.verify;

import java.util.Arrays;
import java.util.List;

import org.mockito.ArgumentCaptor;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

public final class MailAssertions {

    private MailAssertions() {
    }

    public static List<SimpleMailMessage> supportReplies(JavaMailSender sender, String recipient) {
        var capture = ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(sender, atLeastOnce()).send(capture.capture());
        return capture.getAllValues().stream()
                .filter(mail -> mail.getTo() != null && Arrays.asList(mail.getTo()).contains(recipient))
                .filter(mail -> mail.getSubject() != null && mail.getSubject().startsWith("Re: #"))
                .toList();
    }
}
