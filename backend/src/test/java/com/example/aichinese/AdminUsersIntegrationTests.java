package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withEarlierRead;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.fromNewClient;
import static com.example.aichinese.support.LearningApiTestClient.fromRemoteAddress;
import static com.example.aichinese.support.LearningApiTestClient.nextClientIp;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;

import com.example.aichinese.dto.admin.AdminInviteResponse;
import com.example.aichinese.dto.auth.AcceptAdminInviteRequest;
import com.example.aichinese.dto.auth.RegisterStudentRequest;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.AdminInviteRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuthService;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.account.AccountDeletionService;
import com.example.aichinese.service.account.AccountEmailService;
import com.example.aichinese.service.account.AccountGuards;
import com.example.aichinese.service.admin.AdminInviteService;
import com.example.aichinese.service.admin.AdminUserService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.WithEmailDelivery;
import com.fasterxml.jackson.databind.JsonNode;

/**
 * The admin Users section: learners and admins, user search and detail with the account's own recent events,
 * deactivation with its reason, reactivation, and admin invites.
 */
@WithEmailDelivery
class AdminUsersIntegrationTests extends ApiIntegrationTest {

    private static final String USERS = "/api/v1/admin/users";
    private static final String INVITES = "/api/v1/admin/admin-invites";
    private static final String CLIENT_IP = "203.0.113.7";
    private static final Map<String, Object> REASON = Map.of("reason", "Asked by email: pause learning until March.");

    @Autowired
    private AdminInviteRepository adminInviteRepository;

    @Autowired
    private AdminInviteService adminInviteService;

    @Autowired
    private AdminUserService adminUserService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private AccountEmailService accountEmailService;

    @Autowired
    private AuthService authService;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private final List<Long> testInvites = new ArrayList<>();

    @AfterEach
    void retireInvitedAdmins() {
        // These tests commit. Only accounts created by accepting our links should leave the recipient list.
        testInvites.forEach(id -> jdbc.update("""
                update users set active = false
                where email = (select email from admin_invites where id = ? and accepted_at is not null)
                """, id));
    }

    @Test
    void userListSearchesAndFiltersLearnersAndAdmins() throws Exception {
        String marker = "users" + uniqueSuffix();
        for (int index = 0; index < 12; index++) {
            api.registerStudentAccount(marker + "-" + index + "@example.com");
        }
        String newest = marker + "_0@example.com";
        api.registerStudentAccount(newest);
        String adminToken = api.adminToken();

        mockMvc.perform(api.authGet(USERS + "?keyword=" + marker + "&size=5", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(13))
                .andExpect(jsonPath("$.data.items.length()").value(5))
                .andExpect(jsonPath("$.data.items[0].email").value(newest))
                .andExpect(jsonPath("$.data.items[0].role").value("STUDENT"))
                .andExpect(jsonPath("$.data.items[0].passwordHash").doesNotExist());
        mockMvc.perform(api.authGet(USERS + "?keyword=" + marker + "_0", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(1))
                .andExpect(jsonPath("$.data.items[0].email").value(newest));
        mockMvc.perform(api.authGet(USERS + "?keyword=" + marker + "&role=STUDENT", adminToken))
                .andExpect(jsonPath("$.data.totalItems").value(13));
        mockMvc.perform(api.authGet(USERS, adminToken).param("keyword", marker).param("role", "STUDENT")
                        .param("page", String.valueOf(Integer.MAX_VALUE)).param("size", "100"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.page").value(Integer.MAX_VALUE))
                .andExpect(jsonPath("$.data.items").isEmpty())
                .andExpect(jsonPath("$.data.totalItems").value(13));
        mockMvc.perform(api.authGet(USERS + "?keyword=" + marker + "&role=ADMIN", adminToken))
                .andExpect(jsonPath("$.data.totalItems").value(0));
        mockMvc.perform(api.authGet(USERS + "?keyword=" + ADMIN_EMAIL + "&role=ADMIN", adminToken))
                .andExpect(jsonPath("$.data.items[0].role").value("ADMIN"));
        mockMvc.perform(api.authGet(USERS + "?keyword=" + marker + "&active=false", adminToken))
                .andExpect(jsonPath("$.data.totalItems").value(0));
        for (String role : List.of("NOBODY", "VISITOR")) {
            mockMvc.perform(api.authGet(USERS + "?role=" + role, adminToken))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Invalid user role filter."));
        }
    }

    @Test
    void filteringByEitherRoleStillShowsThePrimaryRoleOnce() throws Exception {
        String email = uniqueEmail("both-roles");
        String token = api.registerStudent(email);
        Long id = user(email).getId();
        try (var ignored = temporaryAdminRole(id)) {
            mockMvc.perform(api.authGet("/api/v1/users/me/nav-counts", token))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.mistakes").isNumber())
                    .andExpect(jsonPath("$.data.supportOpen").isNumber());
            for (String role : List.of("", "ADMIN", "STUDENT")) {
                mockMvc.perform(api.authGet(USERS, token).param("keyword", email).param("role", role))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.totalItems").value(1))
                        .andExpect(jsonPath("$.data.items[0].role").value("ADMIN"));
            }
        }
        mockMvc.perform(api.authGet(USERS, token)).andExpect(status().isForbidden());
    }

    @Test
    void deactivationSignsOutBlocksSignInAndIsAuditedWithItsReason() throws Exception {
        String email = uniqueEmail("users-deactivate");
        String studentToken = api.registerStudent(email);
        Long userId = user(email).getId();
        String adminToken = api.adminToken();
        String userPath = USERS + "/" + userId;
        String deactivatePath = userPath + "/deactivate";

        mockMvc.perform(api.authGet(userPath, adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.active").value(true))
                .andExpect(jsonPath("$.data.self").value(false))
                .andExpect(jsonPath("$.data.role").value("STUDENT"))
                .andExpect(jsonPath("$.data.recentAudit[0].actionType").value("ACCOUNT_CREATED"));
        mockMvc.perform(api.jsonPost(deactivatePath, adminToken, Map.of("reason", " ")))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.jsonPost(deactivatePath, studentToken, REASON))
                .andExpect(status().isForbidden());

        mockMvc.perform(api.jsonPost(deactivatePath, adminToken, REASON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.active").value(false))
                .andExpect(jsonPath("$.data.deactivation.reason").value(REASON.get("reason")))
                .andExpect(jsonPath("$.data.recentAudit[0].actorEmail").value(ADMIN_EMAIL))
                .andExpect(jsonPath("$.data.recentAudit[0].actionType").value("ADMIN_USER_DEACTIVATE"));
        mockMvc.perform(api.authGet("/api/v1/auth/me", studentToken)).andExpect(status().isUnauthorized());
        mockMvc.perform(api.loginRequest(email, USER_PASSWORD))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.message").value(
                        "This account is currently unavailable. Please contact the platform administrator."));
        // A retried request changes nothing and is not audited a second time.
        mockMvc.perform(api.jsonPost(deactivatePath, adminToken, REASON))
                .andExpect(status().isOk());
        assertThat(auditEntriesAbout("User", userId))
                .filteredOn(entry -> "ADMIN_USER_DEACTIVATE".equals(entry.getActionType()))
                .hasSize(1);

        mockMvc.perform(api.jsonPost(userPath + "/reactivate", adminToken,
                        Map.of("reason", "Spoke with the learner.")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.active").value(true));
        assertThat(api.login(email, USER_PASSWORD)).isNotBlank();
        assertThat(auditEntriesAbout("User", userId)).anyMatch(entry ->
                "ADMIN_USER_REACTIVATE".equals(entry.getActionType())
                        && "Spoke with the learner.".equals(entry.getReason()));
        assertThat(notificationsOf(email))
                .anyMatch(notification -> "Your account is active again".equals(notification.getTitle()));
    }

    @Test
    void theLatestDeactivationSuppliesTheReasonEvenAfterAClockCorrection() throws Exception {
        String email = uniqueEmail("access-order");
        api.registerStudentAccount(email);
        long userId = user(email).getId();
        String path = USERS + "/" + userId;
        String admin = api.adminToken();
        mockMvc.perform(api.jsonPost(path + "/deactivate", admin, REASON)).andExpect(status().isOk());
        jdbc.update("""
                update audit_logs set created_at = created_at + interval 1 hour
                where target_type = 'User' and target_id = ? and action_type = 'ADMIN_USER_DEACTIVATE'
                """, userId);
        mockMvc.perform(api.authPost(path + "/reactivate", admin)).andExpect(status().isOk());
        String reason = "A separate decision after reactivation.";
        mockMvc.perform(api.jsonPost(path + "/deactivate", admin, Map.of("reason", reason)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.deactivation.reason").value(reason));
        mockMvc.perform(api.authGet(path, admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.deactivation.reason").value(reason))
                .andExpect(jsonPath("$.data.recentAudit[0].reason").value(reason));
    }

    @Test
    void staleAccessChangeCannotUndoAnInterveningDeactivateAndReactivate() throws Exception {
        String email = uniqueEmail("stale-access");
        api.registerStudentAccount(email);
        String path = USERS + "/" + user(email).getId();
        String admin = api.adminToken();
        String original = api.data(mockMvc.perform(api.authGet(path, admin))
                .andExpect(status().isOk()).andReturn()).required("updatedAt").asText();
        String disabled = api.data(mockMvc.perform(api.jsonPost(path + "/deactivate", admin, REASON)
                .param("expectedUpdatedAt", original)).andExpect(status().isOk()).andReturn())
                .required("updatedAt").asText();
        mockMvc.perform(api.authPost(path + "/reactivate", admin).param("expectedUpdatedAt", disabled))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(path + "/deactivate", admin, REASON).param("expectedUpdatedAt", original))
                .andExpect(status().isConflict());
        assertThat(user(email).isActive()).isTrue();
    }

    /** Reactivating runs at once (UI rules: what is easy to take back needs no question): no reason, no body needed. */
    @Test
    void reactivationNeedsNoReason() throws Exception {
        String email = uniqueEmail("users-reactivate");
        api.registerStudentAccount(email);
        Long userId = user(email).getId();
        String adminToken = api.adminToken();
        mockMvc.perform(api.jsonPost(USERS + "/" + userId + "/deactivate", adminToken, REASON))
                .andExpect(status().isOk());

        mockMvc.perform(api.authPost(USERS + "/" + userId + "/reactivate", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.active").value(true))
                .andExpect(jsonPath("$.data.deactivation").doesNotExist());
        assertThat(api.login(email, USER_PASSWORD)).isNotBlank();
        assertThat(auditEntriesAbout("User", userId))
                .filteredOn(entry -> "ADMIN_USER_REACTIVATE".equals(entry.getActionType()))
                .singleElement()
                .satisfies(entry -> assertThat(entry.getReason()).isNull());

        // A blank reason is none; deactivating still needs one.
        mockMvc.perform(api.jsonPost(USERS + "/" + userId + "/deactivate", adminToken, Map.of("reason", " ")))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.jsonPost(USERS + "/" + userId + "/deactivate", adminToken, REASON))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(USERS + "/" + userId + "/reactivate", adminToken, Map.of("reason", "  ")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.active").value(true));
        assertThat(auditEntriesAbout("User", userId))
                .filteredOn(entry -> "ADMIN_USER_REACTIVATE".equals(entry.getActionType()))
                .hasSize(2)
                .allSatisfy(entry -> assertThat(entry.getReason()).isNull());
    }

    @Test
    void adminCannotDeactivateTheirOwnAccount() throws Exception {
        String adminToken = api.adminToken();
        Long adminId = user(ADMIN_EMAIL).getId();

        mockMvc.perform(api.authGet(USERS + "/" + adminId, adminToken))
                .andExpect(jsonPath("$.data.self").value(true))
                .andExpect(jsonPath("$.data.role").value("ADMIN"));
        mockMvc.perform(api.jsonPost(USERS + "/" + adminId + "/deactivate", adminToken, REASON))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("You cannot deactivate your own admin account."));
        mockMvc.perform(api.jsonPost(USERS + "/999999/deactivate", adminToken, REASON))
                .andExpect(status().isNotFound());
    }

    @Test
    void invitedAdminSetsAPasswordAndAppearsAsAnActiveAdmin() throws Exception {
        String email = uniqueEmail("users-invite");
        String adminToken = api.adminToken();

        long inviteId = sendInvite(adminToken, email).path("id").asLong();
        mockMvc.perform(api.authGet(INVITES, adminToken))
                .andExpect(jsonPath("$.data[*].email", hasItem(email)));
        assertThat(userRepository.existsByEmailIgnoreCase(email)).isFalse();
        mockMvc.perform(api.jsonPost(INVITES, adminToken, Map.of("email", ADMIN_EMAIL)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Email is already registered."));

        String rawToken = knownInviteToken(inviteId);
        mockMvc.perform(inviteLink("check", Map.of("token", rawToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.email").value(email));
        mockMvc.perform(inviteLink("accept", Map.of(
                        "token", rawToken, "fullName", "Farid Admin",
                        "password", USER_PASSWORD, "confirmPassword", USER_PASSWORD)))
                .andExpect(status().isOk());

        String newAdminToken = api.login(email, USER_PASSWORD);
        mockMvc.perform(api.authGet("/api/v1/auth/me", newAdminToken))
                .andExpect(jsonPath("$.data.roles[0]").value("ADMIN"))
                .andExpect(jsonPath("$.data.fullName").value("Farid Admin"));
        mockMvc.perform(api.authGet(INVITES, adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[*].email", not(hasItem(email))));
        mockMvc.perform(inviteLink("accept", Map.of(
                        "token", rawToken, "fullName", "Again",
                        "password", USER_PASSWORD, "confirmPassword", USER_PASSWORD)))
                .andExpect(status().isBadRequest());
    }

    @Test
    void acceptingAnInviteLiftsTheSignInPauseOfThatDevice() throws Exception {
        String email = uniqueEmail("invite-lockout");
        long inviteId = sendInvite(api.adminToken(), email).path("id").asLong();
        String clientIp = nextClientIp();
        for (int attempt = 0; attempt < 5; attempt++) {
            mockMvc.perform(api.loginRequest(email, "Not-this-one-1").with(fromRemoteAddress(clientIp)))
                    .andExpect(status().isUnauthorized());
        }
        mockMvc.perform(api.jsonPost("/api/v1/auth/admin-invite/accept", null, Map.of(
                        "token", knownInviteToken(inviteId), "fullName", "Farid Admin",
                        "password", USER_PASSWORD, "confirmPassword", USER_PASSWORD))
                        .with(fromRemoteAddress(clientIp)))
                .andExpect(status().isOk());

        mockMvc.perform(api.loginRequest(email, USER_PASSWORD).with(fromRemoteAddress(clientIp)))
                .andExpect(status().isOk());
    }

    /** "Ask for a new invite" would be wrong advice: none can be sent to an address that has an account. */
    @Test
    void anInviteWhoseAddressSignedUpSaysSoInsteadOfAskingForANewOne() throws Exception {
        String email = uniqueEmail("users-invite-learner");
        String adminToken = api.adminToken();
        String rawToken = knownInviteToken(sendInvite(adminToken, email).path("id").asLong());
        api.registerStudentAccount(email);

        mockMvc.perform(inviteLink("check", Map.of("token", rawToken)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Email is already registered."));
        mockMvc.perform(api.authGet(INVITES, adminToken))
                .andExpect(jsonPath("$.data[*].email", not(hasItem(email))));
        // The admin who wonders where the invite went finds it with the new account.
        assertThat(auditEntriesAbout("User", userRepository.findByEmail(email).orElseThrow().getId()))
                .extracting(AuditLog::getActionType).contains("ACCOUNT_CREATED", "ADMIN_INVITE_CANCELLED");
    }

    /**
     * An admin who is deactivated leaves no way in: whoever they invited could otherwise become an admin and let them back
     * in. An invite another admin has sent again since is that admin's.
     */
    @Test
    void deactivatingAnAdminCancelsTheOpenInvitesTheySent() throws Exception {
        String adminToken = api.adminToken();
        String leaver = uniqueEmail("users-leaver");
        adminInviteService.accept(acceptance(knownInviteToken(sendInvite(adminToken, leaver).path("id").asLong())), CLIENT_IP);
        String leaverToken = api.login(leaver, USER_PASSWORD);
        String open = uniqueEmail("users-leaver-open");
        long openId = sendInvite(leaverToken, open).path("id").asLong();
        String openLink = knownInviteToken(openId);
        String sentAgain = uniqueEmail("users-leaver-again");
        sendInvite(leaverToken, sentAgain);
        sendInvite(adminToken, sentAgain);

        mockMvc.perform(api.jsonPost(USERS + "/" + user(leaver).getId() + "/deactivate", adminToken, REASON))
                .andExpect(status().isOk());

        mockMvc.perform(api.authGet(INVITES, adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[*].email", not(hasItem(open))))
                .andExpect(jsonPath("$.data[*].email", hasItem(sentAgain)));
        mockMvc.perform(inviteLink("accept", Map.of(
                        "token", openLink, "fullName", "Friend Of The Leaver",
                        "password", USER_PASSWORD, "confirmPassword", USER_PASSWORD)))
                .andExpect(status().isBadRequest());
        assertThat(userRepository.existsByEmailIgnoreCase(open)).isFalse();
        assertThat(auditEntriesAbout("AdminInvite", openId))
                .extracting(AuditLog::getActionType, AuditLog::getActorEmail)
                .containsExactlyInAnyOrder(tuple("ADMIN_INVITE_SENT", leaver), tuple("ADMIN_INVITE_CANCELLED", ADMIN_EMAIL));
    }

    @Test
    void deactivationWaitingForAResendLeavesTheOtherAdminsNewLinkAlone() throws Exception {
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        SecurityUserDetails leaver = invitedAdmin(admin);
        SecurityUserDetails replacement = invitedAdmin(admin);
        String email = uniqueEmail("invite-handoff");
        long id = adminInviteService.invite(leaver, email, null, null).id();

        withRowLock(jdbc, "admin_invites",
                pause -> withAfterMethod(adminInviteRepository, "saveAndFlush", pause,
                        () -> adminInviteService.invite(replacement, email, null, null)),
                () -> adminUserService.deactivate(admin, leaver.getUserId(), "Leaving", null));

        assertThat(user(leaver.getUsername()).isActive()).isFalse();
        assertThat(adminInviteRepository.findById(id).orElseThrow().getCancelledAt()).isNull();
        assertThat(auditEntriesAbout("AdminInvite", id)).extracting(AuditLog::getActionType)
                .containsExactly("ADMIN_INVITE_SENT", "ADMIN_INVITE_SENT");
    }

    private SecurityUserDetails invitedAdmin(SecurityUserDetails sender) {
        String email = uniqueEmail("invite-admin");
        long id = adminInviteService.invite(sender, email, null, null).id();
        adminInviteService.accept(acceptance(knownInviteToken(id)), CLIENT_IP);
        return principalFor(email);
    }

    /** "Cancel invite" (A2.04): the invite leaves the pending list and its link stops working; it is audited. */
    @Test
    void aCancelledInviteLinkNoLongerWorks() throws Exception {
        String email = uniqueEmail("users-invite-cancel");
        String adminToken = api.adminToken();
        long inviteId = sendInvite(adminToken, email).path("id").asLong();
        String rawToken = knownInviteToken(inviteId);

        mockMvc.perform(api.authDelete(INVITES + "/" + inviteId, adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Invite cancelled. The link no longer works."));
        mockMvc.perform(api.authGet(INVITES, adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[*].email", not(hasItem(email))));
        mockMvc.perform(inviteLink("check", Map.of("token", rawToken)))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.authDelete(INVITES + "/" + inviteId, adminToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.message").value("This invite was not found."));
        mockMvc.perform(api.authDelete(INVITES + "/" + inviteId,
                        api.registerStudent(uniqueEmail("users-invite-cancel-student"))))
                .andExpect(status().isForbidden());
        mockMvc.perform(inviteLink("accept", Map.of(
                        "token", rawToken, "fullName", "Too Late",
                        "password", USER_PASSWORD, "confirmPassword", USER_PASSWORD)))
                .andExpect(status().isBadRequest());
        assertThat(auditEntriesAbout("AdminInvite", inviteId))
                .extracting(AuditLog::getActionType)
                .contains("ADMIN_INVITE_CANCELLED");
        assertThat(userRepository.existsByEmailIgnoreCase(email)).isFalse();
    }

    /**
     * The Undo of "Cancel invite": the invite is pending again as it was listed (its sending time unchanged) and the link
     * already sent works again. Both steps are audited.
     */
    @Test
    void anUndoneCancelBringsTheSameLinkBack() throws Exception {
        String email = uniqueEmail("users-invite-undo");
        String adminToken = api.adminToken();
        long inviteId = sendInvite(adminToken, email).path("id").asLong();
        String rawToken = knownInviteToken(inviteId);
        backdateInvite(email, 1);
        String sentAt = pendingInvite(adminToken, email).path("sentAt").asText();

        mockMvc.perform(api.authDelete(INVITES + "/" + inviteId, adminToken))
                .andExpect(status().isOk());
        mockMvc.perform(inviteLink("check", Map.of("token", rawToken)))
                .andExpect(status().isBadRequest());

        mockMvc.perform(api.authPost(INVITES + "/" + inviteId + "/restore", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.email").value(email));
        assertThat(pendingInvite(adminToken, email).path("sentAt").asText()).isEqualTo(sentAt);
        mockMvc.perform(inviteLink("check", Map.of("token", rawToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.email").value(email));
        // Undone twice changes nothing more.
        mockMvc.perform(api.authPost(INVITES + "/" + inviteId + "/restore", adminToken))
                .andExpect(status().isOk());
        assertThat(auditEntriesAbout("AdminInvite", inviteId))
                .extracting(AuditLog::getActionType)
                .containsExactlyInAnyOrder("ADMIN_INVITE_SENT", "ADMIN_INVITE_CANCELLED", "ADMIN_INVITE_RESTORED");

        // Once accepted, the invite is an admin account: it is neither cancelled nor restored.
        mockMvc.perform(inviteLink("accept", Map.of(
                        "token", rawToken, "fullName", "Mei Admin",
                        "password", USER_PASSWORD, "confirmPassword", USER_PASSWORD)))
                .andExpect(status().isOk());
        mockMvc.perform(api.authPost(INVITES + "/" + inviteId + "/restore", adminToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This invite was already accepted."));
        mockMvc.perform(api.authDelete(INVITES + "/" + inviteId, adminToken))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authPost(INVITES + "/999999/restore", adminToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.message").value("This invite was not found."));
    }

    @Test
    void aStaleInviteListCannotReplaceCancelOrRestoreANewerLink() throws Exception {
        String admin = api.adminToken();
        String email = uniqueEmail("invite-generation");
        long id = sendInvite(admin, email).required("id").asLong();
        String path = INVITES + "/" + id;
        backdateInvite(email, 1);
        String oldTime = pendingInvite(admin, email).required("sentAt").asText();
        String resend = INVITES + "?operationId=" + UUID.randomUUID();
        JsonNode updated = api.data(mockMvc.perform(api.jsonPost(resend, admin, Map.of("email", email))
                .param("expectedSentAt", oldTime)).andExpect(status().isOk()).andReturn());
        String currentTime = updated.required("sentAt").asText();
        assertThat(currentTime).isNotEqualTo(oldTime);
        // A retry after losing the response can recover the replacement with the original precondition.
        mockMvc.perform(api.jsonPost(resend, admin, Map.of("email", email)).param("expectedSentAt", oldTime))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.sentAt").value(currentTime));
        mockMvc.perform(api.jsonPost(resend, admin, Map.of("email", email)).param("expectedSentAt", currentTime))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPost(INVITES, admin, Map.of("email", email)).param("expectedSentAt", oldTime))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authDelete(path, admin).param("expectedSentAt", oldTime)).andExpect(status().isConflict());
        mockMvc.perform(api.authDelete(path, admin).param("expectedSentAt", currentTime)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(path + "/restore", admin).param("expectedSentAt", oldTime))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPost(INVITES, admin, Map.of("email", email)).param("expectedSentAt", currentTime))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(path, admin)).andExpect(jsonPath("$.data.state").value("CANCELLED"));
        mockMvc.perform(api.authPost(path + "/restore", admin).param("expectedSentAt", currentTime))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.sentAt").value(currentTime));
        assertThat(auditEntriesAbout("AdminInvite", id)).extracting(AuditLog::getActionType)
                .containsExactlyInAnyOrder("ADMIN_INVITE_SENT", "ADMIN_INVITE_SENT", "ADMIN_INVITE_CANCELLED",
                        "ADMIN_INVITE_RESTORED");
    }

    @ParameterizedTest
    @CsvSource({
            "cancel,CANCELLED", "replace,PENDING", "expire,EXPIRED", "accept,REGISTERED", "legacy receipt,PENDING"
    })
    void retryingAnInviteCanOnlyConfirmTheOriginalPendingLink(String change, String state) throws Exception {
        String admin = api.adminToken();
        String email = uniqueEmail("invite-retry");
        String key = UUID.randomUUID().toString();
        String path = INVITES + "?operationId=" + key;
        var body = Map.of("email", email);
        long id = api.data(mockMvc.perform(api.jsonPost(path, admin, body))
                .andExpect(status().isOk()).andReturn()).required("id").asLong();
        switch (change) {
            case "cancel" -> mockMvc.perform(api.authDelete(INVITES + "/" + id, admin)).andExpect(status().isOk());
            case "replace" -> sendInvite(admin, email);
            case "expire" -> jdbc.update("update admin_invites set expires_at = now() where id = ?", id);
            case "accept" -> adminInviteService.accept(acceptance(knownInviteToken(id)), CLIENT_IP);
            case "legacy receipt" -> jdbc.update(
                    "update operation_receipts set request_hash = ?, result_json = ? where operation_id = ?",
                    SecureTokens.sha256Hex("[\"admin.invite\",\"" + email + "\"]"), Long.toString(id), key);
            default -> throw new AssertionError(change);
        }
        mockMvc.perform(api.jsonPost(path, admin, body)).andExpect(status().isConflict());
        JsonNode statusAfterRetry = api.data(mockMvc.perform(api.authGet(INVITES + "/" + id, admin))
                .andExpect(status().isOk()).andReturn());
        assertThat(statusAfterRetry.propertyStream().map(Map.Entry::getKey)).containsExactlyInAnyOrder("state", "sentAt");
        assertThat(statusAfterRetry.required("state").asText()).isEqualTo(state);
        assertThat(auditEntriesAbout("AdminInvite", id))
                .filteredOn(entry -> "ADMIN_INVITE_SENT".equals(entry.getActionType()))
                .hasSize(change.equals("replace") ? 2 : 1);
    }

    /** A cancelled invite sent again is pending again, with a new link. */
    @Test
    void aCancelledInviteCanBeSentAgain() throws Exception {
        String email = uniqueEmail("users-invite-resend");
        String adminToken = api.adminToken();
        long inviteId = sendInvite(adminToken, email).path("id").asLong();
        String oldToken = knownInviteToken(inviteId);
        mockMvc.perform(api.authDelete(INVITES + "/" + inviteId, adminToken))
                .andExpect(status().isOk());

        assertThat(sendInvite(adminToken, email).path("id").asLong()).isEqualTo(inviteId);
        assertThat(pendingInvite(adminToken, email).path("id").asLong()).isEqualTo(inviteId);
        // The new sending replaced the link: the one sent before stays refused.
        mockMvc.perform(inviteLink("check", Map.of("token", oldToken)))
                .andExpect(status().isBadRequest());
    }

    /**
     * Accepting claims the link: an acceptance that read the invite before it was cancelled, sent again (a new link) or
     * accepted by an earlier click creates no admin account.
     */
    @ParameterizedTest
    @ValueSource(strings = { "cancel", "send again", "accept" })
    void anAcceptanceThatReadTheInviteBeforeItChangedCreatesNoAccount(String change) {
        String email = uniqueEmail("users-invite-race");
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        Long inviteId = adminInviteService.invite(admin, email, null, null).id();
        String rawToken = knownInviteToken(inviteId);

        assertHttpError(() -> withEarlierRead(transactionManager,
                () -> adminInviteRepository.findById(inviteId).orElseThrow(),
                () -> adminInviteService.accept(acceptance(rawToken), CLIENT_IP),
                () -> {
                    switch (change) {
                        case "cancel" -> adminInviteService.cancel(admin, inviteId, null);
                        case "send again" -> adminInviteService.invite(admin, email, null, null);
                        case "accept" -> adminInviteService.accept(acceptance(rawToken), CLIENT_IP);
                        default -> throw new AssertionError(change);
                    }
                }), 400, "This invite link is invalid or has expired. Ask an admin to send a new one.");

        // Only the earlier click's account exists.
        assertThat(userRepository.existsByEmailIgnoreCase(email)).isEqualTo(change.equals("accept"));
    }

    @ParameterizedTest
    @ValueSource(strings = { "cancel", "restore" })
    void changesToAnInviteAcceptedSinceItWasReadAreRefused(String operation) {
        String email = uniqueEmail("users-invite-cancel-race");
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        Long inviteId = adminInviteService.invite(admin, email, null, null).id();
        String rawToken = knownInviteToken(inviteId);

        assertHttpError(() -> withEarlierRead(transactionManager,
                () -> adminInviteRepository.findById(inviteId).orElseThrow(),
                () -> cancelOrRestore(operation, admin, inviteId),
                () -> adminInviteService.accept(acceptance(rawToken), CLIENT_IP)), 409, "This invite was already accepted.");

        assertThat(userRepository.existsByEmailIgnoreCase(email)).isTrue();
        assertThat(adminInviteRepository.findById(inviteId).orElseThrow().getCancelledAt()).isNull();
        assertThat(auditEntriesAbout("AdminInvite", inviteId))
                .extracting(AuditLog::getActionType)
                .containsExactly("ADMIN_INVITE_SENT");
    }

    @ParameterizedTest
    @ValueSource(strings = { "cancel", "restore" })
    void changesToAnInviteDeletedSinceItWasReadReturnNotFound(String operation) throws Exception {
        String email = uniqueEmail("users-invite-delete-race");
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        Long inviteId = adminInviteService.invite(admin, email, null, null).id();
        SecurityUserDetails learner = registerVerifiedLearner(email);
        if (operation.equals("cancel")) {
            jdbc.update("update admin_invites set cancelled_at = null where id = ?", inviteId);
        }

        assertHttpError(() -> withEarlierRead(transactionManager,
                () -> adminInviteRepository.findById(inviteId).orElseThrow(),
                () -> cancelOrRestore(operation, admin, inviteId),
                () -> accountDeletionService.delete(learner, email)), 404, "This invite was not found.");

        assertThat(adminInviteRepository.findById(inviteId)).isEmpty();
        assertHttpError(() -> adminInviteService.status(inviteId), 404, "This invite was not found.");
        assertThat(auditEntriesAbout("AdminInvite", inviteId))
                .extracting(AuditLog::getActionType)
                .containsExactly("ADMIN_INVITE_SENT");
    }

    @ParameterizedTest
    @ValueSource(booleans = { true, false })
    void invitationAndAuditLabelsFollowTheMailboxOwnerAtEachSending(boolean resend) throws Exception {
        String email = uniqueEmail("transferred-invite");
        var admin = principalFor(ADMIN_EMAIL);
        Long id = adminInviteService.invite(admin, email, null, null).id();
        var first = registerVerifiedLearner(email);
        String movedTo = uniqueEmail("invite-first");
        accountEmailService.requestChange(first, movedTo, USER_PASSWORD, nextClientIp());
        accountEmailService.confirm(knownEmailChangeToken(first.getUserId()), nextClientIp());

        if (resend) {
            assertThat(adminInviteService.invite(admin, email, null, null).id()).isEqualTo(id);
        }
        var second = registerVerifiedLearner(email);
        accountDeletionService.delete(second, email);

        assertThat(adminInviteRepository.existsById(id)).isEqualTo(!resend);
        var labels = auditEntriesAbout("AdminInvite", id).stream().map(AuditLog::getTargetLabel).toList();
        if (resend) {
            assertThat(labels).containsExactlyInAnyOrder(email, AccountGuards.deletedAccountEmail(second.getUserId()));
        } else {
            assertThat(labels).containsExactly(email);
        }

        accountDeletionService.delete(principalFor(movedTo), movedTo);
        assertThat(adminInviteRepository.existsById(id)).isFalse();
        assertThat(auditEntriesAbout("AdminInvite", id)).extracting(AuditLog::getTargetLabel)
                .contains(AccountGuards.deletedAccountEmail(first.getUserId())).doesNotContain(email);
    }

    private SecurityUserDetails registerVerifiedLearner(String email) throws Exception {
        api.registerStudentAccount(email);
        assertThat(jdbc.update("update users set email_verified_at = ? where email = ?",
                Timestamp.valueOf(LocalDateTime.now()), email)).isOne();
        return principalFor(email);
    }

    /**
     * Accepting an admin invite and claiming the same address through student sign-up or an email change both acquire
     * the invite row lock before touching {@code users}, so they serialize cleanly with no InnoDB AB-BA deadlock.
     */
    @ParameterizedTest
    @ValueSource(strings = { "register", "email-change" })
    void claimingTheSameAddressSerializesWithAcceptingAnAdminInviteWithoutDeadlock(String competingFlow)
            throws Exception {
        String email = uniqueEmail("users-invite-lock-order");
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        Long inviteId = adminInviteService.invite(admin, email, null, null).id();
        String rawInviteToken = knownInviteToken(inviteId);
        String emailChangeToken = null;
        if (competingFlow.equals("email-change")) {
            String existingEmail = uniqueEmail("users-invite-changer");
            api.registerStudentAccount(existingEmail);
            accountEmailService.requestChange(principalFor(existingEmail), email, USER_PASSWORD, nextClientIp());
            emailChangeToken = knownEmailChangeToken(user(existingEmail).getId());
        }
        String changeToken = emailChangeToken;

        assertHttpError(() -> withRowLock(jdbc, "admin_invites",
                pause -> withAfterMethod(adminInviteRepository, "markAccepted", pause,
                        () -> adminInviteService.accept(acceptance(rawInviteToken), CLIENT_IP)),
                () -> {
                    if (competingFlow.equals("register")) {
                        authService.registerStudent(new RegisterStudentRequest(
                                "Competing Student", email, USER_PASSWORD, USER_PASSWORD, null), CLIENT_IP);
                    } else {
                        accountEmailService.confirm(changeToken, CLIENT_IP);
                    }
                    return null;
                }), 400, "Email is already registered.");

        assertThat(user(email).requirePrimaryRole()).isEqualTo(RoleName.ADMIN);
        assertThat(adminInviteRepository.findById(inviteId).orElseThrow().getAcceptedAt()).isNotNull();
    }

    /** The admin who misses a pending invite finds why with the account that took its address; an expired one is not missed. */
    @ParameterizedTest
    @CsvSource({ "email-change, true", "email-change, false", "register, false" })
    void anOpenInviteCancelledByAnAccountIsExplainedInItsHistory(String flow, boolean open) throws Exception {
        String email = uniqueEmail("users-invite-claimed");
        Long inviteId = adminInviteService.invite(principalFor(ADMIN_EMAIL), email, null, null).id();
        if (!open) {
            jdbc.update("update admin_invites set expires_at = ? where id = ?",
                    Timestamp.valueOf(LocalDateTime.now().minusMinutes(1)), inviteId);
        }
        if (flow.equals("register")) {
            api.registerStudentAccount(email);
        } else {
            String existingEmail = uniqueEmail("users-invite-mover");
            api.registerStudentAccount(existingEmail);
            accountEmailService.requestChange(principalFor(existingEmail), email, USER_PASSWORD, nextClientIp());
            accountEmailService.confirm(knownEmailChangeToken(user(existingEmail).getId()), nextClientIp());
        }

        assertThat(adminInviteService.status(inviteId).state()).isEqualTo(AdminInviteResponse.State.REGISTERED);
        assertThat(auditEntriesAbout("User", user(email).getId()).stream()
                .anyMatch(entry -> entry.getActionType().equals("ADMIN_INVITE_CANCELLED"))).isEqualTo(open);
    }

    /** The list can still show an invite that has expired since: the reason is not that somebody changed it. */
    @Test
    void sendingAnExpiredInviteAgainSaysThatItHasExpired() throws Exception {
        String email = uniqueEmail("users-invite-late");
        String admin = api.adminToken();
        JsonNode sent = api.data(mockMvc.perform(api.jsonPost(INVITES, admin, Map.of("email", email)))
                .andExpect(status().isOk()).andReturn());
        jdbc.update("update admin_invites set expires_at = ? where id = ?",
                Timestamp.valueOf(LocalDateTime.now().minusMinutes(1)), sent.required("id").asLong());
        mockMvc.perform(api.authDelete(INVITES + "/" + sent.required("id").asLong(), admin))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This invite has expired. Send a new invite."));
        mockMvc.perform(api.jsonPost(INVITES, admin, Map.of("email", email))
                        .param("expectedSentAt", sent.required("sentAt").asText()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This invite has expired. Send a new invite."));
    }

    /** The mail may never have arrived: an invite nobody used in time is listed for a month and can be sent again. */
    @Test
    void anInviteNobodyUsedInTimeStaysListedForAMonth() throws Exception {
        String email = uniqueEmail("users-invite-unused");
        String admin = api.adminToken();
        long id = api.data(mockMvc.perform(api.jsonPost(INVITES, admin, Map.of("email", email)))
                .andExpect(status().isOk()).andReturn()).required("id").asLong();
        String listed = "$.data[?(@.email == '" + email + "')]";
        for (int daysAgo : List.of(1, 31, 1)) {
            jdbc.update("update admin_invites set expires_at = ? where id = ?",
                    Timestamp.valueOf(LocalDateTime.now().minusDays(daysAgo)), id);
            mockMvc.perform(api.authGet(INVITES, admin))
                    .andExpect(jsonPath(listed).value(hasSize(daysAgo == 1 ? 1 : 0)));
        }
        mockMvc.perform(api.jsonPost(INVITES, admin, Map.of("email", email))).andExpect(status().isOk());
        assertThat(Instant.parse(pendingInvite(admin, email).required("expiresAt").asText()))
                .isAfter(Instant.now().plus(6, ChronoUnit.DAYS));
    }

    @Test
    void anExpiredCancelledInviteStaysCancelled() throws Exception {
        String email = uniqueEmail("users-invite-expired");
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        Long inviteId = adminInviteService.invite(admin, email, null, null).id();
        adminInviteService.cancel(admin, inviteId, null);
        jdbc.update("update admin_invites set expires_at = ? where id = ?",
                Timestamp.valueOf(LocalDateTime.now().minusMinutes(1)), inviteId);

        mockMvc.perform(api.authPost(INVITES + "/" + inviteId + "/restore", api.adminToken()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This invite has expired. Send a new invite."));
        assertThat(adminInviteRepository.findById(inviteId).orElseThrow().getCancelledAt()).isNotNull();
    }

    private void cancelOrRestore(String operation, SecurityUserDetails admin, Long inviteId) {
        if (operation.equals("cancel")) {
            adminInviteService.cancel(admin, inviteId, null);
        } else {
            adminInviteService.restore(admin, inviteId, null);
        }
    }

    private static AcceptAdminInviteRequest acceptance(String rawToken) {
        return new AcceptAdminInviteRequest(rawToken, "Invited Admin", USER_PASSWORD, USER_PASSWORD, null);
    }

    /** The pending invite to this address, as the Users page lists it. */
    private JsonNode pendingInvite(String adminToken, String email) throws Exception {
        JsonNode pending = api.data(mockMvc.perform(api.authGet(INVITES, adminToken))
                .andExpect(status().isOk())
                .andReturn());
        for (JsonNode invite : pending) {
            if (email.equals(invite.path("email").asText())) {
                return invite;
            }
        }
        throw new AssertionError("No pending invite to " + email);
    }

    /** The pending list shows when each invite was last sent, newest first: sending one again moves it to the top. */
    @Test
    void anInviteSentAgainIsTheNewestPendingInvite() throws Exception {
        String adminToken = api.adminToken();
        String first = uniqueEmail("users-invite-again");
        String second = uniqueEmail("users-invite-later");
        for (String email : List.of(first, second)) {
            sendInvite(adminToken, email);
        }
        backdateInvite(first, 2);
        backdateInvite(second, 1);
        sendInvite(adminToken, first);

        JsonNode pending = api.data(mockMvc.perform(api.authGet(INVITES, adminToken))
                .andExpect(status().isOk())
                .andReturn());
        List<String> pendingEmails = pending.findValuesAsText("email");
        assertThat(pendingEmails).containsSubsequence(first, second);
        assertThat(pendingEmails).filteredOn(first::equals).hasSize(1);
    }

    /** Sending an invite again answers with the time of this sending, not of the one it replaces. */
    @Test
    void anInviteSentAgainReportsThisSendingAsItsSentTime() throws Exception {
        String adminToken = api.adminToken();
        String email = uniqueEmail("users-invite-resent");
        sendInvite(adminToken, email);
        backdateInvite(email, 2);
        Instant resentFrom = Instant.now().minus(1, ChronoUnit.MINUTES);

        JsonNode resent = sendInvite(adminToken, email);

        assertThat(OffsetDateTime.parse(resent.path("sentAt").asText()).toInstant()).isAfter(resentFrom);
    }

    /** The newly created invite was first sent on an earlier day. */
    private void backdateInvite(String email, int daysAgo) {
        Timestamp sentAt = Timestamp.valueOf(LocalDateTime.now().minusDays(daysAgo));
        assertThat(jdbc.update("update admin_invites set created_at = ?, updated_at = ? where email = ?",
                sentAt, sentAt, email)).isOne();
    }

    /** The admin sidebar counts AI reports and open support requests; learners count their mistakes. */
    @Test
    void navCountsShowEachRoleItsOwnBadges() throws Exception {
        mockMvc.perform(api.authGet("/api/v1/users/me/nav-counts", api.adminToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.aiReports").isNumber())
                .andExpect(jsonPath("$.data.supportOpen").isNumber())
                .andExpect(jsonPath("$.data.mistakes").doesNotExist());
        mockMvc.perform(api.authGet("/api/v1/users/me/nav-counts", api.registerStudent(uniqueEmail("users-nav"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.mistakes").value(0))
                .andExpect(jsonPath("$.data.aiReports").doesNotExist())
                .andExpect(jsonPath("$.data.supportOpen").doesNotExist());
    }

    @Test
    void onlyAdminsUseTheseEndpoints() throws Exception {
        String studentToken = api.registerStudent(uniqueEmail("users-student"));

        mockMvc.perform(api.authGet(USERS, studentToken)).andExpect(status().isForbidden());
        mockMvc.perform(api.jsonPost(INVITES, studentToken, Map.of("email", uniqueEmail("x"))))
                .andExpect(status().isForbidden());
        mockMvc.perform(get(USERS)).andExpect(status().isUnauthorized());
    }

    private JsonNode sendInvite(String adminToken, String email) throws Exception {
        return api.data(mockMvc.perform(api.jsonPost(INVITES, adminToken, Map.of("email", email)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.email").value(email))
                .andReturn());
    }

    /** The raw link token only exists in the e-mail: give the stored invite a known token. */
    private String knownInviteToken(long inviteId) {
        testInvites.add(inviteId);
        String rawToken = SecureTokens.newHexToken();
        assertThat(jdbc.update("update admin_invites set token_hash = ? where id = ?",
                SecureTokens.sha256Hex(rawToken), inviteId)).isOne();
        return rawToken;
    }

    /**
     * Each invite link call ({@code check}, {@code accept}) gets its own unique remote IP so the shared per-IP rate
     * limiter never collides across tests in the cached context. The limiter itself is unit-tested separately.
     */
    private MockHttpServletRequestBuilder inviteLink(String action, Object body) throws Exception {
        return api.jsonPost("/api/v1/auth/admin-invite/" + action, null, body)
                .with(fromNewClient());
    }
}
