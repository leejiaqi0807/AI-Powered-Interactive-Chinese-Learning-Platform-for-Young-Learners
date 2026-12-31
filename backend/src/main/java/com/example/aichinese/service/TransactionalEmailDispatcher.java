package com.example.aichinese.service;

import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.context.ApplicationEventPublisher;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

import com.example.aichinese.config.AsyncConfig;
import com.example.aichinese.observability.Signals;
import com.example.aichinese.entity.User;

import lombok.RequiredArgsConstructor;

/**
 * Composes account mail, support replies and the optional admin digest. Account mail and digests are dispatched
 * after commit. Support sends its prepared reply between transactions so it can record the SMTP outcome.
 *
 * <p>Every e-mail is written in its reader's language: an account's preferred language (which the interface language
 * switch keeps current), the inviting admin's for an admin invite, and for a visitor's support reply the language of
 * the Help page form the visitor wrote from; English when there is none. The fixed words come from {@link EmailTexts};
 * links, names, numbers and typed text (a reply) go in as they are.
 */
@Service
@RequiredArgsConstructor
public class TransactionalEmailDispatcher {

    private static final String BLANK_LINE = System.lineSeparator() + System.lineSeparator();

    private final ApplicationEventPublisher eventPublisher;
    private final EmailService emailService;
    private final OutboundCostGuard guard;
    private final EmailTexts texts;

    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueuePasswordReset(User recipient, String resetLink) {
        publish(recipient.getEmail(), recipient.getPreferredLanguage(), "passwordReset", Map.of("link", resetLink));
    }

    /**
     * The link that confirms a new e-mail address of {@code account}; it goes to the new address, so it proves the user
     * owns it.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueueEmailChangeConfirmation(User account, String newEmail, String confirmLink) {
        publish(newEmail, account.getPreferredLanguage(), "emailChange", Map.of("link", confirmLink));
    }

    /** The link that confirms a new student's address; learning goes on while it waits. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueueSignupConfirmation(User account, String confirmLink) {
        publish(account.getEmail(), account.getPreferredLanguage(), "signupConfirmation",
                Map.of("name", account.getDisplayName(), "link", confirmLink));
    }

    /**
     * An invite to someone without an account yet: written in the language of the admin who sends it, the one thing
     * known about the invite's language.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueueAdminInvite(String email, User inviter, String inviteLink) {
        publish(email, inviter.getPreferredLanguage(), "adminInvite",
                Map.of("inviter", inviter.getDisplayName(), "link", inviteLink));
    }

    /**
     * Support's answer to a request, e-mailed to the requester (a learner or a visitor of the Help page). {@code language}
     * is the learner's language, or the one the visitor sent the request in (null when not known: English).
     */
    public EmailDeliveryRequested supportReply(String email, String language, int requestNumber, String subject,
            String reply, String helpLink, boolean learner) {
        var values = Map.of("number", Integer.toString(requestNumber), "subject", subject, "reply", reply, "helpLink", helpLink);
        return new EmailDeliveryRequested(email, texts.text(language, "supportReply.subject", values),
                texts.text(language, learner ? "supportReply.learnerBody" : "supportReply.body", values));
    }

    /** The admins' daily summary e-mail: each queue with something waiting, its count and a link to it. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueueReviewQueueDigest(User recipient, List<WaitingQueue> waiting) {
        String language = recipient.getPreferredLanguage();
        StringBuilder body = new StringBuilder(texts.text(language, "reviewQueueDigest.intro"));
        for (WaitingQueue queue : waiting) {
            body.append(BLANK_LINE)
                    .append(texts.text(language, "reviewQueueDigest.queue", Map.of(
                            "queue", texts.text(language, queue.queue().textKey),
                            "count", Long.toString(queue.count()))))
                    .append(System.lineSeparator()).append(queue.link());
        }
        body.append(BLANK_LINE).append(texts.text(language, "reviewQueueDigest.switchOffNote"));
        eventPublisher.publishEvent(new EmailDeliveryRequested(
                recipient.getEmail(), texts.text(language, "reviewQueueDigest.subject"), body.toString()));
    }

    /** The queues of the daily summary, as the admin sidebar counts them. */
    public enum ReviewQueue {

        AI_REPORTS("reviewQueueDigest.aiReports"),
        SUPPORT_REQUESTS("reviewQueueDigest.supportRequests");

        private final String textKey;

        ReviewQueue(String textKey) {
            this.textKey = textKey;
        }
    }

    /** One queue of the daily summary: which one, how many items wait in it and the absolute link to its page. */
    public record WaitingQueue(ReviewQueue queue, long count, String link) {
    }

    @Async(AsyncConfig.APPLICATION_TASK_EXECUTOR)
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void deliver(EmailDeliveryRequested event) {
        send(event);
    }

    public boolean send(EmailDeliveryRequested event) {
        long started = Signals.begin("mail_dispatch");
        String outcome = "error";
        try (var permit = guard.mail(event.email(), event.subject(), event.body())) {
            if (!permit.allowed()) {
                outcome = "rejected";
                return false;
            }
            boolean sent = emailService.sendEmail(event.email(), event.subject(), event.body());
            permit.complete(sent);
            outcome = sent ? "ok" : "unavailable";
            return sent;
        } catch (RuntimeException | Error failure) {
            outcome = Signals.outcome(failure);
            throw failure;
        } finally {
            Signals.end("mail_dispatch", started, outcome);
        }
    }

    /** An e-mail whose subject and body are the texts {@code name}.subject and {@code name}.body of {@link EmailTexts}. */
    private void publish(String email, String language, String name, Map<String, String> values) {
        eventPublisher.publishEvent(new EmailDeliveryRequested(
                email,
                texts.text(language, name + ".subject", values),
                texts.text(language, name + ".body", values)));
    }

    /**
     * Localized mail content. When published as an application event, delivery runs after commit.
     */
    public record EmailDeliveryRequested(String email, String subject, String body) {

        private static final Pattern HEADER_BREAKS = Pattern.compile("[\\p{Cc}\\p{Zl}\\p{Zp}]+");

        /** Every subject must fit a single header line, including text supplied by a support requester. */
        public EmailDeliveryRequested {
            subject = HEADER_BREAKS.matcher(subject).replaceAll(" ").strip();
        }

        @Override
        public String toString() {
            return "EmailDeliveryRequested[email=[REDACTED], subjectLen=" + subject.length()
                    + ", bodyLen=" + body.length() + "]";
        }
    }
}
