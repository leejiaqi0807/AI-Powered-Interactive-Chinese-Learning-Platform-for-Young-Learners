package com.example.aichinese.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.verify;

import java.util.Arrays;
import java.util.List;

import org.mockito.ArgumentCaptor;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.web.util.UriComponents;
import org.springframework.web.util.UriComponentsBuilder;

import com.example.aichinese.service.TransactionalEmailDispatcher.EmailDeliveryRequested;

public final class MailAssertions {

    private MailAssertions() {
    }

    /** Read the actual link in the email, including the page and all query parameters. */
    public static UriComponents linkIn(EmailDeliveryRequested mail) {
        String link = mail.body().lines().filter(line -> line.startsWith("http")).findFirst().orElseThrow();
        return UriComponentsBuilder.fromUriString(link).build();
    }

    public static String linkToken(UriComponents link, String parameter) {
        var values = link.getQueryParams().get(parameter);
        assertThat(values).as("email link parameter %s", parameter).singleElement().asString().matches("[0-9a-f]{64}");
        return values.getFirst();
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
