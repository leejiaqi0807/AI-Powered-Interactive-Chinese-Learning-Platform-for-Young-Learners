package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.fromNewClient;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.admin.ReviewQueueDigestService;
import com.example.aichinese.support.ApiIntegrationTest;

/**
 * E-mail switched off, as in the test profile: a request that needs a mail is refused and loses nothing, and learners
 * read support's answers in the app.
 */
class EmailDeliveryDisabledTests extends ApiIntegrationTest {

    @Autowired
    private ReviewQueueDigestService digest;
    @Autowired
    private SystemSettingRepository systemSettings;

    @Test
    void pausedMailLeavesTheDigestDayAvailableAndExposesTheSettingToTheAccountPage() throws Exception {
        String key = ReviewQueueDigestService.LAST_RUN_DAY_KEY;
        mockMvc.perform(get("/api/v1/public/platform-settings"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.emailDeliveryAvailable").value(false));
        var before = systemSettings.findValueByKey(key);
        var morning = Clock.fixed(Instant.parse("2099-03-10T01:00:00Z"), ZoneOffset.UTC);
        assertThat(digest.sendIfDue(morning)).isZero();
        assertThat(systemSettings.findValueByKey(key)).isEqualTo(before);
        mockMvc.perform(api.authGet("/api/v1/users/me/account", api.adminToken()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.emailDeliveryAvailable").value(false));
    }

    @Test
    void unavailableMailPreservesExistingResetChangeAndInviteLinks() throws Exception {
        String email = uniqueEmail("issued-links");
        String student = api.registerStudent(email);
        long userId = user(email).getId();
        String replacement = uniqueEmail("pending-change");
        String invitee = uniqueEmail("pending-invite");
        String reset = SecureTokens.newHexToken();
        String change = SecureTokens.newHexToken();
        String invite = SecureTokens.newHexToken();
        jdbc.update("""
                insert into password_reset_tokens (user_id, token_hash, expires_at, created_at, updated_at)
                values (?, ?, now() + interval 1 hour, now(), now())
                """, userId, SecureTokens.sha256Hex(reset));
        jdbc.update("""
                insert into email_change_tokens (user_id, new_email, token_hash, expires_at, created_at, updated_at)
                values (?, ?, ?, now() + interval 1 hour, now(), now())
                """, userId, replacement, SecureTokens.sha256Hex(change));
        jdbc.update("""
                insert into admin_invites (email, token_hash, expires_at, created_at, updated_at)
                values (?, ?, now() + interval 1 day, now(), now())
                """, invitee, SecureTokens.sha256Hex(invite));

        String admin = api.adminToken();
        for (String address : new String[] {email, uniqueEmail("absent")}) {
            expectMailUnavailable(api.jsonPost("/api/v1/auth/forgot-password", null, Map.of("email", address)));
        }
        expectMailUnavailable(api.jsonPost("/api/v1/users/me/email-change", student,
                Map.of("newEmail", uniqueEmail("different"), "currentPassword", USER_PASSWORD)));
        expectMailUnavailable(api.jsonPost("/api/v1/users/me/email-change/resend", student, Map.of()));
        expectMailUnavailable(api.jsonPost("/api/v1/admin/admin-invites", admin, Map.of("email", invitee)));

        assertThat(jdbc.queryForList("select token_hash from password_reset_tokens where user_id = ? and used_at is null",
                String.class, userId)).containsExactly(SecureTokens.sha256Hex(reset));
        assertThat(jdbc.queryForList("select token_hash from email_change_tokens where user_id = ? and used_at is null",
                String.class, userId)).containsExactly(SecureTokens.sha256Hex(change));
        mockMvc.perform(api.jsonPost("/api/v1/auth/admin-invite/check", null, Map.of("token", invite)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.email").value(invitee));
    }

    @Test
    void askingForAConfirmationEmailSaysThatNoneCanBeSentAndIssuesNoLink() throws Exception {
        String email = uniqueEmail("unsent-confirmation");
        mockMvc.perform(api.authPost("/api/v1/users/me/email-confirmation", api.registerStudent(email)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.deliveryAvailable").value(false));
        assertThat(jdbc.queryForObject("select count(*) from email_confirmation_tokens where user_id = ?",
                Long.class, user(email).getId())).isZero();
    }

    private void expectMailUnavailable(MockHttpServletRequestBuilder request) throws Exception {
        mockMvc.perform(request.with(fromNewClient())).andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Email links are currently unavailable. Please try again later."));
    }

    @Test
    void learnersReceiveOneInAppReplyAndCanFollowUpWithoutMail() throws Exception {
        String email = uniqueEmail("in-app-support");
        String token = api.registerStudent(email);
        String admin = api.adminToken();
        int number = api.sendSupportRequest(token, "ACCOUNT", "My profile", "Help");
        String own = "/api/v1/users/me/support/" + number;
        String staff = "/api/v1/admin/support/" + supportRequestId(number);
        long initial = api.read(staff, admin)
                .path("messages").get(0).required("id").asLong();
        String reply = staff + "/replies?lastMessageId=" + initial + "&operationId=" + UUID.randomUUID();
        for (int i = 0; i < 2; i++) {
            mockMvc.perform(api.jsonPost(reply, admin, Map.of("body", "Try again")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                    .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("IN_APP"));
        }
        assertThat(notificationsOf(email)).hasSize(1);
        long answered = api.read(staff, admin)
                .path("messages").get(1).required("id").asLong();
        String followUp = own + "/replies?operationId=" + UUID.randomUUID();
        for (int i = 0; i < 2; i++) {
            mockMvc.perform(api.supportFollowUp(followUp, token, "Still stuck"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                    .andExpect(jsonPath("$.data.request.closesAt").doesNotExist())
                    .andExpect(jsonPath("$.data.messages[1].body").value("Try again"))
                    .andExpect(jsonPath("$.data.messages[2].fromSupport").value(false))
                    .andExpect(jsonPath("$.data.messages.length()").value(3));
        }
        // While it waits, the learner can add to it.
        mockMvc.perform(api.supportFollowUp(own + "/replies?operationId=" + UUID.randomUUID(), token, "It is lesson 3."))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"));
        mockMvc.perform(api.authPost(staff + "/solve?lastMessageId=" + answered, admin))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPost(staff + "/replies?lastMessageId=" + answered, admin, Map.of("body", "Stale")))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(staff, admin)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                .andExpect(jsonPath("$.data.messages.length()").value(4))
                .andExpect(jsonPath("$.data.messages[2].body").value("Still stuck"))
                .andExpect(jsonPath("$.data.messages[3].body").value("It is lesson 3."));
    }

    /** A deactivated learner can't open the inbox: like a visitor's, the answer waits until it can reach them. */
    @Test
    void aReplyToADeactivatedLearnerIsNotRecordedAsDelivered() throws Exception {
        String email = uniqueEmail("deactivated-support");
        String token = api.registerStudent(email);
        String admin = api.adminToken();
        int number = api.sendSupportRequest(token, "ACCOUNT", "My profile", "Help");
        String account = "/api/v1/admin/users/" + user(email).getId();
        mockMvc.perform(api.jsonPost(account + "/deactivate", admin, Map.of("reason", "Shared account.")))
                .andExpect(status().isOk());

        String path = "/api/v1/admin/support/" + supportRequestId(number);
        mockMvc.perform(api.jsonPost(path + "/replies", admin, Map.of("body", "Try again")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Email delivery is turned off. Your reply is still in the editor."));
        mockMvc.perform(api.authGet(path, admin))
                .andExpect(jsonPath("$.data.readsInbox").value(false))
                .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                .andExpect(jsonPath("$.data.messages.length()").value(1));

        mockMvc.perform(api.jsonPost(account + "/reactivate", admin, Map.of())).andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(path + "/replies", admin, Map.of("body", "Try again")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("ANSWERED"));
    }

    @Test
    void turningOffMailKeepsTheRequestOpenWithoutRecordingASentReply() throws Exception {
        int number = api.sendVisitorRequest(Map.of(
                "email", uniqueEmail("disabled-mail"), "topic", "OTHER", "message", "Please help."));
        String admin = api.adminToken();
        String path = "/api/v1/admin/support/" + supportRequestId(number);
        mockMvc.perform(api.jsonPost(path + "/replies?operationId=" + UUID.randomUUID(), admin, Map.of("body", "Reply")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Email delivery is turned off. Your reply is still in the editor."));
        mockMvc.perform(api.authGet(path, admin)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                .andExpect(jsonPath("$.data.request.closesAt").doesNotExist())
                .andExpect(jsonPath("$.data.messages.length()").value(1));
    }
}
