package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.fromRemoteAddress;
import static com.example.aichinese.support.LearningApiTestClient.nextClientIp;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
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

class EmailDeliveryDisabledTests extends ApiIntegrationTest {

    @Autowired
    private ReviewQueueDigestService digest;
    @Autowired
    private SystemSettingRepository systemSettings;

    @Test
    void pausedMailLeavesTheDigestDayAvailableAndExposesTheSettingToTheAccountPage() throws Exception {
        String key = ReviewQueueDigestService.LAST_RUN_DAY_KEY;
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
                insert into password_reset_tokens (user_id, token, expires_at, created_at, updated_at)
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

        assertThat(jdbc.queryForList("select token from password_reset_tokens where user_id = ? and used_at is null",
                String.class, userId)).containsExactly(SecureTokens.sha256Hex(reset));
        assertThat(jdbc.queryForList("select token_hash from email_change_tokens where user_id = ? and used_at is null",
                String.class, userId)).containsExactly(SecureTokens.sha256Hex(change));
        mockMvc.perform(api.jsonPost("/api/v1/auth/admin-invite/check", null, Map.of("token", invite)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.email").value(invitee));
    }

    private void expectMailUnavailable(MockHttpServletRequestBuilder request) throws Exception {
        mockMvc.perform(request.with(fromRemoteAddress(nextClientIp()))).andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Email links are currently unavailable. Please try again later."));
    }

    @Test
    void turningOffMailKeepsTheRequestOpenWithoutRecordingASentReply() throws Exception {
        var form = Map.of("email", uniqueEmail("disabled-mail"), "topic", "OTHER", "message", "Please help.");
        int number = api.data(mockMvc.perform(api.jsonPost("/api/v1/public/support", null, form)
                        .with(fromRemoteAddress(nextClientIp())))
                .andExpect(status().isOk()).andReturn()).path("number").asInt();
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
