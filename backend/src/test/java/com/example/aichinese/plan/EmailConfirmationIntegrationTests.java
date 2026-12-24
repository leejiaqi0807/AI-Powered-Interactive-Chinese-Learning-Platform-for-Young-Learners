package com.example.aichinese.plan;

import static com.example.aichinese.support.LearningApiTestClient.fromNewClient;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.event.ApplicationEvents;
import org.springframework.test.context.event.RecordApplicationEvents;
import org.springframework.test.web.servlet.RequestBuilder;
import org.springframework.web.util.UriComponents;
import org.springframework.web.util.UriComponentsBuilder;

import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.User;
import com.example.aichinese.service.TransactionalEmailDispatcher.EmailDeliveryRequested;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.WithEmailDelivery;

/** A new student's e-mail confirmation: the link sent at sign-up, sending it again, and opening it. */
@RecordApplicationEvents
@WithEmailDelivery
class EmailConfirmationIntegrationTests extends ApiIntegrationTest {

    private static final String CONFIRM = "/api/v1/auth/confirm-signup-email";
    private static final String RESEND = "/api/v1/users/me/email-confirmation";
    private static final String NEW_PASSWORD = "NewPassword456!";

    @Autowired
    private ApplicationEvents events;

    @Test
    void signUpSendsALinkAndOpeningItConfirmsTheAddressOnce() throws Exception {
        String email = uniqueEmail("confirm-open");
        String token = api.registerStudent(email);
        User user = user(email);
        assertThat(user.getEmailVerifiedAt()).isNull();
        assertThat(jdbc.queryForObject("select count(*) from email_confirmation_tokens where user_id = ?",
                Long.class, user.getId())).isEqualTo(1L);

        String raw = latestConfirmationToken(email);
        mockMvc.perform(confirm(raw))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.email").value(email));
        assertThat(user(email).getEmailVerifiedAt()).isNotNull();
        mockMvc.perform(api.authGet("/api/v1/students/home", token))
                .andExpect(jsonPath("$.data.email.confirmed").value(true));

        mockMvc.perform(confirm(raw))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This confirmation link is invalid or has already been used."));
        mockMvc.perform(api.authPost(RESEND, token))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Your email address is already confirmed."));
    }

    /**
     * The link of "Forgot password" went to the same mailbox, so a password set with it confirms the address too: Home
     * stops asking, and the confirmation link is not needed any more. A reset that is refused confirms nothing.
     */
    @Test
    void resettingThePasswordThroughTheMailedLinkConfirmsTheAddress() throws Exception {
        String email = uniqueEmail("confirm-reset");
        api.registerStudentAccount(email);
        String confirmation = latestConfirmationToken(email);
        mockMvc.perform(api.jsonPost("/api/v1/auth/forgot-password", null, Map.of("email", email)).with(fromNewClient()))
                .andExpect(status().isOk());
        String reset = tokenOf(latestLink(email));
        mockMvc.perform(resetPassword(reset, "AnotherPassword123!"))
                .andExpect(status().isBadRequest());
        assertThat(user(email).getEmailVerifiedAt()).isNull();

        mockMvc.perform(resetPassword(reset, NEW_PASSWORD)).andExpect(status().isOk());

        assertThat(user(email).getEmailVerifiedAt()).isNotNull();
        assertThat(auditEntriesAbout("User", user(email).getId())).extracting(AuditLog::getActionType)
                .containsOnlyOnce("EMAIL_CONFIRMED");
        mockMvc.perform(api.authGet("/api/v1/students/home", api.login(email, NEW_PASSWORD)))
                .andExpect(jsonPath("$.data.email.confirmed").value(true))
                .andExpect(jsonPath("$.data.email.linkOpen").value(false));
        mockMvc.perform(confirm(confirmation)).andExpect(status().isBadRequest());
    }

    @Test
    void anExpiredOrUnknownLinkIsRefused() throws Exception {
        String email = uniqueEmail("confirm-expired");
        api.registerStudentAccount(email);
        User user = user(email);
        String raw = latestConfirmationToken(email);
        assertThat(jdbc.update("update email_confirmation_tokens set expires_at = ? where user_id = ? and used_at is null",
                Timestamp.valueOf(LocalDateTime.now().minusMinutes(1)), user.getId())).isOne();
        mockMvc.perform(confirm(raw))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This confirmation link has expired."));
        mockMvc.perform(confirm("not-a-real-token"))
                .andExpect(status().isBadRequest());
        assertThat(user(email).getEmailVerifiedAt()).isNull();
    }

    @Test
    void theLinkCanBeSentAgainOnceAMinuteAndOnlyTheNewestWorks() throws Exception {
        String email = uniqueEmail("confirm-resend");
        String token = api.registerStudent(email);
        mockMvc.perform(api.authPost(RESEND, token))
                .andExpect(status().isTooManyRequests());

        User user = user(email);
        String older = latestConfirmationToken(email);
        ageOpenLink(user);
        // Home sends the learner to the inbox only while a link in it works.
        mockMvc.perform(api.authGet("/api/v1/students/home", token))
                .andExpect(jsonPath("$.data.email.linkOpen").value(true));
        jdbc.update("update email_confirmation_tokens set expires_at = now(6) - interval 1 minute where user_id = ?", user.getId());
        mockMvc.perform(api.authGet("/api/v1/students/home", token))
                .andExpect(jsonPath("$.data.email.linkOpen").value(false));
        mockMvc.perform(api.authPost(RESEND, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.linkOpen").value(true))
                .andExpect(jsonPath("$.data.email").value(email))
                .andExpect(jsonPath("$.data.confirmed").value(false));
        mockMvc.perform(confirm(older))
                .andExpect(status().isBadRequest());
        mockMvc.perform(confirm(latestConfirmationToken(email)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.email").value(email));
    }

    /** Home can say which limit stopped "Send the link again": the reason reaches the student, not a general sentence. */
    @Test
    void theStudentIsToldWhichLimitStoppedTheLink() throws Exception {
        String email = uniqueEmail("confirm-limits");
        String token = api.registerStudent(email);
        mockMvc.perform(api.authPost(RESEND, token))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.message").value("We just sent a link. Please wait a minute before asking for another one."));

        // Five links in the last day, the newest more than a minute ago.
        User user = user(email);
        for (int link = 1; link < 5; link++) {
            ageOpenLink(user);
            mockMvc.perform(api.authPost(RESEND, token)).andExpect(status().isOk());
        }
        ageOpenLink(user);
        mockMvc.perform(api.authPost(RESEND, token))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.message").value("You have reached the confirmation link limit for the past day. Please try again later."));

        // Once the oldest link leaves the rolling window, another link is available immediately.
        int aged = jdbc.update("update email_confirmation_tokens set created_at = ? where user_id = ? order by id limit 1",
                Timestamp.valueOf(LocalDateTime.now().minusDays(1).minusMinutes(1)), user.getId());
        assertThat(aged).isOne();
        mockMvc.perform(api.authPost(RESEND, token)).andExpect(status().isOk());
    }

    @Test
    void sendingAgainNeedsASignedInUser() throws Exception {
        mockMvc.perform(post(RESEND))
                .andExpect(status().isUnauthorized());
    }

    private String latestConfirmationToken(String email) {
        UriComponents url = latestLink(email);
        assertThat(url.getPath()).endsWith("/confirm-email");
        assertThat(url.getQueryParams().getFirst("kind")).isEqualTo("signup");
        return tokenOf(url);
    }

    /** The link of the last e-mail sent to {@code email}. */
    private UriComponents latestLink(String email) {
        String body = events.stream(EmailDeliveryRequested.class)
                .filter(message -> email.equals(message.email()))
                .map(EmailDeliveryRequested::body)
                .toList().getLast();
        String link = body.lines().filter(line -> line.startsWith("http")).findFirst().orElseThrow();
        return UriComponentsBuilder.fromUriString(link).build();
    }

    private static String tokenOf(UriComponents url) {
        String token = url.getQueryParams().getFirst("token");
        assertThat(token).isNotBlank();
        return token;
    }

    /** A new password typed twice; the second time always as {@link #NEW_PASSWORD}. */
    private RequestBuilder resetPassword(String token, String password) throws Exception {
        return api.jsonPost("/api/v1/auth/reset-password", null,
                Map.of("token", token, "password", password, "confirmPassword", NEW_PASSWORD)).with(fromNewClient());
    }

    private void ageOpenLink(User user) {
        int updated = jdbc.update("update email_confirmation_tokens set created_at = ? where user_id = ? and used_at is null",
                Timestamp.valueOf(LocalDateTime.now().minusMinutes(2)), user.getId());
        assertThat(updated).isOne();
    }

    private RequestBuilder confirm(String raw) throws Exception {
        return api.jsonPost(CONFIRM, null, Map.of("token", raw));
    }
}
