package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.fromNewClient;
import static com.example.aichinese.support.LearningApiTestClient.fromRemoteAddress;
import static com.example.aichinese.support.LearningApiTestClient.nextClientIp;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.MailAssertions.supportReplies;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.event.ApplicationEvents;
import org.springframework.test.context.event.RecordApplicationEvents;

import com.example.aichinese.entity.SupportRequest;
import com.example.aichinese.repository.SupportRequestRepository;
import com.example.aichinese.service.TransactionalEmailDispatcher.EmailDeliveryRequested;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.WithEmailDelivery;

/**
 * E-mails in their reader's language, end to end: the interface language switch keeps the account's language current
 * (without touching the name) and the e-mails follow it, a learner's support reply included; a visitor's support reply
 * follows the Help page language the visitor wrote from; an admin invite follows the inviting admin, and the new admin
 * keeps the language they accepted in.
 */
@RecordApplicationEvents
@WithEmailDelivery
class LocalizedEmailIntegrationTests extends ApiIntegrationTest {

    private static final String PROFILE = "/api/v1/users/me/profile";
    private static final Pattern INVITE_TOKEN = Pattern.compile("[?&]invite=([A-Za-z0-9]+)");

    @Autowired
    private ApplicationEvents events;

    @Autowired
    private JavaMailSender mailSender;

    @Autowired
    private SupportRequestRepository supportRequestRepository;

    @Test
    void theLanguageSwitchIsKeptWithoutTheNameAndTheEmailsFollowIt() throws Exception {
        String email = uniqueEmail("mail-language-switch");
        String token = api.registerStudent(email);
        mockMvc.perform(api.jsonPut(PROFILE, token, Map.of("displayName", "Nur Aina", "preferredLanguage", "en")))
                .andExpect(status().isOk());

        // The switch sends the language alone: the name stays.
        mockMvc.perform(api.jsonPut(PROFILE, token, Map.of("preferredLanguage", "ms")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fullName").value("Nur Aina"))
                .andExpect(jsonPath("$.data.preferredLanguage").value("ms"));
        var account = user(email);
        assertThat(account.getPreferredLanguage()).isEqualTo("ms");
        assertThat(account.getDisplayName()).isEqualTo("Nur Aina");
        // A name saved from another device keeps the language used for the next e-mail.
        mockMvc.perform(api.jsonPut(PROFILE, token, Map.of("displayName", "Aina Hassan")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fullName").value("Aina Hassan"))
                .andExpect(jsonPath("$.data.preferredLanguage").value("ms"));
        mockMvc.perform(api.jsonPut(PROFILE, token, Map.of()))
                .andExpect(status().isBadRequest());
        // A name that is sent must still be a name.
        mockMvc.perform(api.jsonPut(PROFILE, token, Map.of("displayName", "  ", "preferredLanguage", "ms")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.displayName[0]").value("Display name is required."));

        // The sign-up confirmation went out in English, the language the account was created in.
        assertThat(sentTo(email)).extracting(EmailDeliveryRequested::subject).containsExactly("Confirm your email address");

        String forgotIp = nextClientIp();
        mockMvc.perform(api.jsonPost("/api/v1/auth/forgot-password", null, Map.of("email", email))
                        .with(fromRemoteAddress(forgotIp)))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPut(PROFILE, token, Map.of("preferredLanguage", "zh-CN"))).andExpect(status().isOk());
        mockMvc.perform(api.jsonPost("/api/v1/auth/forgot-password", null, Map.of("email", email))
                        .with(fromRemoteAddress(forgotIp)))
                .andExpect(status().isOk());

        assertThat(sentTo(email)).extracting(EmailDeliveryRequested::subject).containsExactly(
                "Confirm your email address", "Permintaan tetapan semula kata laluan", "密码重置请求");
    }

    /** Both the localized reply and the in-app notification link the learner to the same request. */
    @Test
    void aLearnersReplyIsInTheAccountsLanguage() throws Exception {
        String studentEmail = uniqueEmail("mail-language-learner");
        String studentToken = api.registerStudent(studentEmail);
        mockMvc.perform(api.jsonPut(PROFILE, studentToken, Map.of("preferredLanguage", "zh-CN")))
                .andExpect(status().isOk());
        int number = api.data(mockMvc.perform(api.authMultipart("/api/v1/users/me/support", studentToken)
                                .param("topic", "CLASSES").param("subject", "视频无法播放").param("message", "It stops."))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.email").value(studentEmail))
                        .andReturn())
                .path("number").asInt();

        mockMvc.perform(api.jsonPost("/api/v1/admin/support/" + supportRequestId(number) + "/replies", api.adminToken(),
                        Map.of("body", "Try another browser.")))
                .andExpect(status().isOk());

        var reply = supportReplies(mailSender, studentEmail).getFirst();
        assertThat(reply.getSubject()).isEqualTo("Re: #" + number + " 视频无法播放");
        assertThat(reply.getText())
                .startsWith("Try another browser.")
                .contains("请登录 MandarinSpark 查看或跟进请求 #" + number + "。")
                .endsWith("http://localhost:5175/student/support?request=" + number);
        assertThat(notificationsOf(studentEmail)).singleElement().satisfies(note ->
                assertThat(note.getTargetPath()).isEqualTo("/student/support?request=" + number));
    }

    @Test
    void aVisitorsReplyIsInTheLanguageTheyWroteFrom() throws Exception {
        String chineseVisitor = uniqueEmail("mail-visitor-zh");
        String unknownVisitor = uniqueEmail("mail-visitor-fr");
        SupportRequest chinese = visitorRequest(chineseVisitor, "zh-CN");
        SupportRequest unknown = visitorRequest(unknownVisitor, "fr");
        assertThat(chinese.getRequesterLanguage()).isEqualTo("zh-CN");
        assertThat(unknown.getRequesterLanguage()).isNull();

        String adminToken = api.adminToken();
        for (SupportRequest request : List.of(chinese, unknown)) {
            mockMvc.perform(api.jsonPost("/api/v1/admin/support/" + request.getId() + "/replies", adminToken,
                            Map.of("body", "Please reset your password again.")))
                    .andExpect(status().isOk());
        }

        var chineseReply = supportReplies(mailSender, chineseVisitor).getFirst();
        assertThat(chineseReply.getSubject()).isEqualTo("Re: #" + chinese.getNumber() + " 我无法登录");
        assertThat(chineseReply.getText())
                .startsWith("Please reset your password again.")
                .contains("如需跟进请求 #" + chinese.getNumber() + "，请通过 MandarinSpark 联系表单留言。")
                .endsWith("http://localhost:5175/help?request=" + chinese.getNumber() + "#contact");
        assertThat(supportReplies(mailSender, unknownVisitor).getFirst().getText())
                .contains("For more help with request #" + unknown.getNumber() + ", use the MandarinSpark contact form.")
                .endsWith("http://localhost:5175/help?request=" + unknown.getNumber() + "#contact");
    }

    /** "Sign in to follow up" would send a deactivated learner to a sign-in that is refused. */
    @Test
    void aDeactivatedLearnersReplyPointsToTheContactForm() throws Exception {
        String studentEmail = uniqueEmail("mail-deactivated-learner");
        String studentToken = api.registerStudent(studentEmail);
        int number = api.data(mockMvc.perform(api.authMultipart("/api/v1/users/me/support", studentToken)
                                .param("topic", "ACCOUNT").param("subject", "My account").param("message", "Why?"))
                        .andExpect(status().isOk()).andReturn())
                .path("number").asInt();
        jdbc.update("update users set active = false where email = ?", studentEmail);

        mockMvc.perform(api.jsonPost("/api/v1/admin/support/" + supportRequestId(number) + "/replies", api.adminToken(),
                        Map.of("body", "Your account is under review.")))
                .andExpect(status().isOk());

        assertThat(supportReplies(mailSender, studentEmail).getFirst().getText())
                .contains("For more help with request #" + number + ", use the MandarinSpark contact form.")
                .endsWith("http://localhost:5175/help?request=" + number + "#contact");
    }

    /**
     * The invitee has no account yet: the invite is in the inviting admin's language. The new admin's account takes
     * the language of the page they accepted on (English when none is sent).
     */
    @Test
    void anAdminInviteFollowsTheInviterAndTheNewAdminKeepsTheirOwnLanguage() throws Exception {
        String malayAdmin = uniqueEmail("mail-invite-ms-admin");
        String inviteToken = invite(api.adminToken(), malayAdmin);
        assertThat(single(sentTo(malayAdmin)).subject()).isEqualTo("You are invited to be a MandarinSpark admin");
        accept(inviteToken, "Farid Admin", "ms");
        assertThat(user(malayAdmin).getPreferredLanguage()).isEqualTo("ms");

        String invitedByMalayAdmin = uniqueEmail("mail-invite-by-ms");
        String secondToken = invite(api.login(malayAdmin, USER_PASSWORD), invitedByMalayAdmin);
        EmailDeliveryRequested sent = single(sentTo(invitedByMalayAdmin));
        assertThat(sent.subject()).isEqualTo("Anda dijemput menjadi pentadbir MandarinSpark");
        assertThat(sent.body()).startsWith("Farid Admin menjemput anda untuk membantu menguruskan MandarinSpark.");
        accept(secondToken, "Siti Admin", null);
        assertThat(user(invitedByMalayAdmin).getPreferredLanguage()).isEqualTo("en");
    }

    @Test
    void retryingAnUnconfirmedInvitationQueuesOnlyOneEmailAndPreservesTheSendTime() throws Exception {
        String email = uniqueEmail("mail-invite-retry");
        String admin = api.adminToken();
        String path = "/api/v1/admin/admin-invites";
        String key = UUID.randomUUID().toString();
        Map<String, String> body = Map.of("email", email);
        var first = api.data(mockMvc.perform(api.jsonPost(path, admin, body).param("operationId", key))
                .andExpect(status().isOk()).andReturn());
        var repeated = api.data(mockMvc.perform(api.jsonPost(path, admin, body).param("operationId", key))
                .andExpect(status().isOk()).andReturn());
        assertThat(repeated).isEqualTo(first);
        single(sentTo(email));
        String item = path + "/" + first.required("id").asLong();
        mockMvc.perform(api.authGet(item, admin)).andExpect(jsonPath("$.data.state").value("PENDING"));
        mockMvc.perform(api.authDelete(item, admin)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(item, admin))
                .andExpect(jsonPath("$.data.state").value("CANCELLED"))
                .andExpect(jsonPath("$.data.sentAt").value(first.required("sentAt").asText()));
        mockMvc.perform(api.authPost(item + "/restore", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(item, admin)).andExpect(jsonPath("$.data.state").value("PENDING"));
    }

    private SupportRequest visitorRequest(String email, String language) throws Exception {
        int number = api.data(mockMvc.perform(api.jsonPost("/api/v1/public/support", null, Map.of(
                                "email", email, "topic", "ACCOUNT", "message", "我无法登录\nThe new password fails.",
                                "language", language))
                        .with(fromNewClient()))
                .andExpect(status().isOk())
                .andReturn()).path("number").asInt();
        return supportRequestRepository.findById(supportRequestId(number)).orElseThrow();
    }

    /** Sends an admin invite and returns the token of the link it e-mails. */
    private String invite(String adminToken, String email) throws Exception {
        mockMvc.perform(api.jsonPost("/api/v1/admin/admin-invites", adminToken, Map.of("email", email)))
                .andExpect(status().isOk());
        Matcher link = INVITE_TOKEN.matcher(single(sentTo(email)).body());
        assertThat(link.find()).as("the invite e-mail holds its link").isTrue();
        return link.group(1);
    }

    private void accept(String inviteToken, String fullName, String language) throws Exception {
        Map<String, Object> body = new HashMap<>(Map.of(
                "token", inviteToken, "fullName", fullName, "password", USER_PASSWORD, "confirmPassword", USER_PASSWORD));
        if (language != null) {
            body.put("preferredLanguage", language);
        }
        mockMvc.perform(api.jsonPost("/api/v1/auth/admin-invite/accept", null, body)
                        .with(fromNewClient()))
                .andExpect(status().isOk());
    }

    /** The e-mails queued to {@code email} during this test, in order. */
    private List<EmailDeliveryRequested> sentTo(String email) {
        return events.stream(EmailDeliveryRequested.class).filter(sent -> sent.email().equals(email)).toList();
    }

    private static EmailDeliveryRequested single(List<EmailDeliveryRequested> sent) {
        assertThat(sent).hasSize(1);
        return sent.getFirst();
    }
}
