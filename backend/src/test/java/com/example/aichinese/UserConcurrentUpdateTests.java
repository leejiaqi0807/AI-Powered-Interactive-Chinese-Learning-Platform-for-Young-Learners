package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.readCommitted;
import static com.example.aichinese.support.ConcurrentTransactions.withEarlierRead;
import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.NEW_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.dto.account.NotificationPreferencesDto;
import com.example.aichinese.dto.auth.ChangePasswordRequest;
import com.example.aichinese.dto.auth.LoginRequest;
import com.example.aichinese.dto.auth.UpdateProfileRequest;
import com.example.aichinese.entity.EmailChangeToken;
import com.example.aichinese.entity.EmailConfirmationToken;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.repository.EmailChangeTokenRepository;
import com.example.aichinese.repository.EmailConfirmationTokenRepository;
import com.example.aichinese.repository.RefreshTokenRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.account.AccountDeletionService;
import com.example.aichinese.service.account.AccountEmailService;
import com.example.aichinese.service.account.AccountService;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.account.EmailConfirmationService;
import com.example.aichinese.service.admin.AdminUserService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.WithEmailDelivery;
import com.example.aichinese.util.AfterCommit;

/**
 * Account changes that overlap in real transactions: what one request read earlier must not bring back stale fields,
 * sessions, links or a deleted account's data. Also versions and sign-in times while the server clock moves back.
 */
@WithEmailDelivery
class UserConcurrentUpdateTests extends ApiIntegrationTest {

    @Autowired
    private AuthService authService;

    @Autowired
    private AccountService accountService;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private AccountEmailService accountEmailService;

    @Autowired
    private EmailConfirmationService emailConfirmationService;

    @Autowired
    private EmailChangeTokenRepository emailChangeTokenRepository;

    @Autowired
    private EmailConfirmationTokenRepository emailConfirmationTokenRepository;

    @Autowired
    private RefreshTokenRepository refreshTokenRepository;

    @Autowired
    private AdminUserService adminUserService;

    @Autowired
    private AccountDeletionService accountDeletionService;

    @Autowired
    private AuditLogService auditLogService;

    @Autowired
    private NotificationService notificationService;

    private final List<Long> testAdmins = new ArrayList<>();
    private User student;
    private SecurityUserDetails principal;

    @BeforeEach
    void createAccount() throws Exception {
        String email = uniqueEmail("concurrent-account");
        api.registerStudentAccount(email);
        student = user(email);
        principal = signedIn(student);
    }

    @AfterEach
    void retireTestAdmins() {
        // These transactions commit, so active admins would receive later tests' notifications.
        testAdmins.forEach(id -> jdbc.update("update users set active = false where id = ?", id));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void lateProfileOrPreferencesSaveCannotRestorePasswordAndRevokedSession(boolean preferences) throws Exception {
        String oldAccessToken = api.login(student.getEmail(), USER_PASSWORD);
        if (preferences) {
            makeAdmin();
        }
        assertHttpError(() -> withEarlierAccountRead(
                preferences ? this::updatePreferences : this::updateProfile,
                () -> authService.changePassword(principal,
                        new ChangePasswordRequest(USER_PASSWORD, NEW_PASSWORD, NEW_PASSWORD),
                        "203.0.113.121")), 401);

        User saved = user(student.getEmail());
        assertThat(passwordEncoder.matches(NEW_PASSWORD, saved.getPasswordHash())).isTrue();
        assertThat(saved.getSessionVersion()).isGreaterThan(student.getSessionVersion());
        mockMvc.perform(api.authGet("/api/v1/auth/me", oldAccessToken)).andExpect(status().isUnauthorized());
        assertThat(api.login(student.getEmail(), NEW_PASSWORD)).isNotBlank();
        if (preferences) {
            assertThat(saved.isNotifyReviewQueues()).isTrue();
        } else {
            assertThat(saved.getDisplayName()).isEqualTo(student.getDisplayName());
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void lateProfileOrPreferencesSaveCannotRunOnADisabledAccount(boolean preferences) throws Exception {
        if (preferences) {
            makeAdmin();
        }
        String oldAccessToken = api.login(student.getEmail(), USER_PASSWORD);
        assertHttpError(() -> withEarlierAccountRead(
                preferences ? this::updatePreferences : this::updateProfile, () -> setStudentActive(false)), 401);

        User saved = user(student.getEmail());
        assertThat(saved.isActive()).isFalse();
        assertThat(saved.getDisplayName()).isEqualTo(student.getDisplayName());
        assertThat(saved.isNotifyReviewQueues()).isTrue();
        mockMvc.perform(api.authGet("/api/v1/auth/me", oldAccessToken)).andExpect(status().isUnauthorized());
    }

    @Test
    void deactivatingAnAccountKeepsItsEditVersionMovingForwardAcrossClockChanges() {
        LocalDateTime previous = LocalDateTime.now().plusHours(1).withNano(0);
        jdbc.update("update users set updated_at = ? where id = ?", Timestamp.valueOf(previous), student.getId());
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);

        var result = adminUserService.deactivate(admin, student.getId(), "Access review", null);

        assertThat(result.updatedAt()).isAfter(previous);
        assertThat(user(student.getEmail()).getUpdatedAt()).isEqualTo(result.updatedAt());
    }

    @Test
    void rotationPreservesTheOriginalSignInTimeWhenTheClockMovesBack() {
        var token = refreshTokenService.issue(student, true);
        LocalDateTime signIn = LocalDateTime.now().plusHours(1).withNano(0);
        jdbc.update("update refresh_tokens set created_at = ? where family_id = ?", Timestamp.valueOf(signIn), token.sessionId());

        var rotated = refreshTokenService.rotate(token.rawToken());

        assertThat(refreshTokenService.sessionStartedAt(student.getId(), rotated.refreshToken().sessionId()))
                .isEqualTo(signIn);
    }

    @Test
    void lateProfileSaveKeepsPreferencesChangedInAnotherRequest() throws Exception {
        makeAdmin();
        withEarlierAccountRead(this::updateProfile, this::updatePreferences);

        User saved = user(student.getEmail());
        assertThat(saved.getDisplayName()).isEqualTo("Updated profile");
        assertThat(saved.getPreferredLanguage()).isEqualTo("ms");
        assertThat(saved.isNotifyReviewQueues()).isFalse();
    }

    @Test
    void lateWritesAfterDeletionKeepTheActorAnonymousAndLeaveNoNotification() {
        accountDeletionService.delete(principal, student.getEmail());
        auditLogService.safeRecord(student, "LATE_EVENT", "User", student.getId(), "Earlier account activity.");
        notificationService.safeCreateNotification(student,
                NotificationService.draft(NotificationType.SYSTEM, "Earlier account activity",
                        "A late notice for " + student.getEmail(), null, null, null));

        assertThat(jdbc.queryForObject(
                "select actor_email from audit_logs where actor_user_id = ? and action_type = 'LATE_EVENT'",
                String.class, student.getId())).isEqualTo("deleted-" + student.getId() + "@deleted.invalid");
        assertThat(jdbc.queryForObject("select count(*) from notifications where user_id = ?",
                Long.class, student.getId())).isZero();
    }

    @Test
    void aDelayedProfileSavePreservesAccountAnonymisation() {
        assertHttpError(() -> withEarlierAccountRead(this::updateProfile,
                () -> accountDeletionService.delete(principal, student.getEmail())), 401);

        User deleted = userRepository.findById(student.getId()).orElseThrow();
        assertThat(deleted.getDisplayName()).isEqualTo("Deleted account");
        assertThat(deleted.getDeletedAt()).isNotNull();
    }

    @Test
    void logoutWithAnEarlierAccountReadDoesNotRevokeANewerPasswordSession() throws Exception {
        AtomicReference<String> passwordSession = new AtomicReference<>();
        withEarlierAccountRead(() -> authService.logout(principal), () -> {
            var changed = authService.changePassword(principal,
                    new ChangePasswordRequest(USER_PASSWORD, NEW_PASSWORD, NEW_PASSWORD),
                    "203.0.113.122");
            passwordSession.set(changed.authResponse().token());
        });

        User saved = user(student.getEmail());
        mockMvc.perform(api.authGet("/api/v1/auth/me", passwordSession.get())).andExpect(status().isOk());
        assertThat(saved.getSessionVersion()).isEqualTo(student.getSessionVersion() + 1);
        assertThat(passwordEncoder.matches(NEW_PASSWORD, saved.getPasswordHash())).isTrue();
    }

    @Test
    void logoutWithAnEarlierAccountReadPreservesConcurrentProfileUpdate() throws Exception {
        withEarlierAccountRead(() -> authService.logout(principal), this::updateProfile);

        User saved = user(student.getEmail());
        assertThat(refreshTokenRepository.existsByUserIdAndFamilyIdAndRevokedAtIsNullAndExpiresAtAfter(
                student.getId(), principal.getSessionId(), LocalDateTime.now())).isFalse();
        assertThat(saved.getSessionVersion()).isEqualTo(student.getSessionVersion());
        assertThat(saved.getDisplayName()).isEqualTo("Updated profile");
        assertThat(saved.getPreferredLanguage()).isEqualTo("ms");
    }

    @ParameterizedTest
    @CsvSource({"true,true", "true,false", "false,true", "false,false"})
    void anEarlierLinkReadCannotConsumeAUsedOrRetiredEmailToken(boolean signup, boolean used) {
        String raw = signup ? createSignupLink() : createChangeLink(uniqueEmail("first-address"));
        String hash = SecureTokens.sha256Hex(raw);
        assertHttpError(() -> withEarlierRead(transactionManager, () -> readEmailLink(signup, hash),
                () -> confirmEmail(signup, raw), () -> {
            if (used) {
                confirmEmail(signup, raw);
                if (!signup) {
                    // The old destination becomes free again; replay must not revert the account to that address.
                    confirmChange(createChangeLink(uniqueEmail("second-address")));
                }
            } else {
                new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
                    if (signup) {
                        emailConfirmationTokenRepository.retireOpenTokensForUser(student.getId(), LocalDateTime.now());
                    } else {
                        emailChangeTokenRepository.retireOpenTokensForUser(student.getId(), LocalDateTime.now());
                    }
                });
            }
        }), 400, "This confirmation link is invalid or has already been used.");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void anEarlierPasswordReadCannotAuthorizeAnotherPasswordOrEmailChange(boolean emailChange) {
        Runnable change = emailChange
                ? () -> accountEmailService.requestChange(principal, uniqueEmail("late-email"), USER_PASSWORD, "203.0.113.123", null)
                : () -> authService.changePassword(principal,
                        new ChangePasswordRequest(USER_PASSWORD, "AnotherPassword789!", "AnotherPassword789!"),
                        "203.0.113.123");

        assertHttpError(() -> withEarlierAccountRead(change, () -> authService.changePassword(principal,
                new ChangePasswordRequest(USER_PASSWORD, NEW_PASSWORD, NEW_PASSWORD),
                "203.0.113.124")), 401, FriendlyErrorMessageResolver.SESSION_EXPIRED);
        assertThat(passwordEncoder.matches(NEW_PASSWORD, user(student.getEmail()).getPasswordHash())).isTrue();
        assertThat(emailChangeTokenRepository.findPendingChange(student.getId(), LocalDateTime.now()))
                .isEmpty();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void anEarlierLinkReadCannotConfirmAfterAccountDeactivation(boolean signup) {
        String raw = signup ? createSignupLink() : createChangeLink(uniqueEmail("disabled-address"));
        String hash = SecureTokens.sha256Hex(raw);
        assertHttpError(() -> withEarlierRead(transactionManager, () -> readEmailLink(signup, hash),
                () -> confirmEmail(signup, raw), () -> setStudentActive(false)),
                400, "This confirmation link is invalid or has already been used.");
        User saved = userRepository.findById(student.getId()).orElseThrow();
        assertThat(saved.getEmail()).isEqualTo(student.getEmail());
        assertThat(saved.getEmailVerifiedAt()).isNull();
    }

    @Test
    void loginWithAnEarlierPasswordReadCannotCreateASessionAfterPasswordChange() {
        assertHttpError(() -> withEarlierAccountRead(() -> authService.login(
                new LoginRequest(student.getEmail(), USER_PASSWORD, true), "203.0.113.125"),
                () -> authService.changePassword(principal,
                        new ChangePasswordRequest(USER_PASSWORD, NEW_PASSWORD, NEW_PASSWORD),
                        "203.0.113.126")), 401, "Invalid email or password.");
    }

    @Test
    void rotationWithAnEarlierTokenReadCannotRestoreASignedOutSession() {
        var signedIn = authService.login(new LoginRequest(student.getEmail(), USER_PASSWORD, true),
                "203.0.113.127").refreshToken();
        String raw = signedIn.rawToken();
        SecurityUserDetails loginPrincipal = new SecurityUserDetails(student, true, signedIn.sessionId());
        String hash = SecureTokens.sha256Hex(raw);
        Long tokenId = jdbc.queryForObject("select id from refresh_tokens where token_hash = ?", Long.class, hash);
        assertHttpError(() -> withEarlierRead(transactionManager, () -> refreshTokenRepository.findById(tokenId).orElseThrow(),
                () -> authService.refreshSession(raw),
                () -> authService.logout(loginPrincipal)), 401, "Refresh session is invalid or expired.");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void emailResendUsesTheLatestSendHistoryAfterWaitingForTheAccount(boolean dailyLimit) {
        if (dailyLimit) {
            for (int count = 0; count < 3; count++) createSignupLink();
        }
        ageConfirmationLinks();
        assertHttpError(() -> withEarlierAccountRead(() -> emailConfirmationService.resend(principal), () -> {
            emailConfirmationService.resend(principal);
            if (dailyLimit) ageConfirmationLinks();
        }), 429, dailyLimit
                ? "You have reached the confirmation link limit for the past day. Please try again later."
                : "We just sent a link. Please wait a minute before asking for another one.");
        assertThat(jdbc.queryForObject("select count(*) from email_confirmation_tokens where user_id = ?",
                Long.class, student.getId())).isEqualTo(dailyLimit ? 5L : 2L);
    }

    @Test
    void profileAndSettingsCannotReturnAccountDetailsAfterTheBrowserSignsOut() {
        var otherBrowser = signedIn(student);
        authService.logout(principal);

        assertHttpError(() -> authService.getCurrentUser(principal), 401);
        assertHttpError(() -> accountService.settings(principal), 401);
        assertThat(authService.getCurrentUser(otherBrowser).email()).isEqualTo(student.getEmail());
        assertThat(accountService.settings(otherBrowser).email()).isEqualTo(student.getEmail());
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void confirmedAddressesRemainInOwnershipOrderWhenTheNextLinkOpensImmediately(boolean legacy) throws Exception {
        String first = student.getEmail();
        String second = uniqueEmail("next-owner-address");
        String change = createChangeLink(second);

        if (legacy) {
            // Older confirmations could be recorded after a subsequent change.
            confirmChange(change);
            auditLogService.safeRecord(student, "EMAIL_CONFIRMED", AuditLogService.TARGET_USER,
                    student.getId(), "Earlier address confirmed.");
        } else {
            String signup = createSignupLink();
            withPausedOperation(pause -> new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
                AfterCommit.run(pause);
                emailConfirmationService.confirm(signup);
            }), () -> {
                assertThat(auditLogRepository.findConfirmedAddresses(student.getId())).hasSize(1);
                confirmChange(change);
            });
        }

        // Account deletion uses this history to distinguish the owner's requests from the next mailbox owner's.
        assertThat(auditLogRepository.findConfirmedAddresses(student.getId()))
                .extracting(address -> address.email()).containsExactly(first, second);
    }

    @Test
    void returningToTheSignupAddressCannotReviveItsOldConfirmationLink() {
        String first = student.getEmail();
        String signup = createSignupLink();
        confirmChange(createChangeLink(uniqueEmail("temporary-address")));
        confirmChange(createChangeLink(first));

        assertHttpError(() -> emailConfirmationService.confirm(signup), 400,
                "This confirmation link is invalid or has already been used.");
        assertThat(user(first).getEmailVerifiedAt()).isNotNull();
    }

    @Test
    void resendingAnEmailChangeRespectsACancellationThatCommittedWhileItWaited() {
        createChangeLink(uniqueEmail("cancelled-destination"));
        assertHttpError(() -> withEarlierAccountRead(
                () -> accountEmailService.resendLink(principal, "203.0.113.130", null),
                () -> accountEmailService.cancel(principal, null)), 400);
        assertThat(emailChangeTokenRepository.findPendingChange(student.getId(), LocalDateTime.now())).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void adminStatusChangeUsesCurrentStateInsteadOfSkippingAnEarlierMatchingState(boolean active) throws Exception {
        String oldAccessToken = api.login(student.getEmail(), USER_PASSWORD);
        setStudentActive(active);
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        withEarlierAccountRead(() -> changeAccountStatus(admin, student.getId(), active),
                () -> changeAccountStatus(admin, student.getId(), !active));

        assertThat(userRepository.findById(student.getId()).orElseThrow().isActive()).isEqualTo(active);
        mockMvc.perform(api.authGet("/api/v1/auth/me", oldAccessToken)).andExpect(status().isUnauthorized());
    }

    /**
     * A deletion that read the account before an admin deactivated it decides on the account it finds once locked: the
     * request's session no longer holds, so nothing is deleted.
     */
    @Test
    void anAccountDeactivatedWhileItsDeletionWaitedIsNotDeleted() {
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        assertHttpError(() -> withEarlierAccountRead(
                () -> accountDeletionService.delete(principal, student.getEmail()),
                () -> changeAccountStatus(admin, student.getId(), false)),
                401, FriendlyErrorMessageResolver.SESSION_EXPIRED);
        User kept = userRepository.findById(student.getId()).orElseThrow();
        assertThat(kept.isActive()).isFalse();
        assertThat(kept.getDeletedAt()).isNull();
        assertThat(kept.getEmail()).isEqualTo(student.getEmail());
    }

    @Test
    void adminCannotReactivateAnAccountDeletedAfterTheEarlierRead() {
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        assertHttpError(() -> withEarlierAccountRead(
                () -> adminUserService.reactivate(admin, student.getId(), "Earlier account read", null),
                () -> accountDeletionService.delete(principal, student.getEmail())),
                400, "A deleted account can't be reactivated.");
        User deleted = userRepository.findById(student.getId()).orElseThrow();
        assertThat(deleted.isActive()).isFalse();
        assertThat(deleted.getDeletedAt()).isNotNull();
        assertThat(deleted.getEmail()).isEqualTo("deleted-" + student.getId() + "@deleted.invalid");
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void anAdminWhoseSessionEndedCannotChangeAnotherAccountAfterAnEarlierRead(boolean deactivated) {
        SecurityUserDetails admin = newAdmin();
        SecurityUserDetails otherAdmin = newAdmin();
        assertHttpError(() -> withEarlierRead(transactionManager,
                () -> userRepository.findWithRolesById(admin.getUserId()).orElseThrow(),
                () -> adminUserService.deactivate(admin, student.getId(), "Delayed admin action", null),
                () -> {
                    if (deactivated) adminUserService.deactivate(otherAdmin, admin.getUserId(), "Account unavailable", null);
                    else authService.logout(admin);
                }), 401, FriendlyErrorMessageResolver.SESSION_EXPIRED);
        assertThat(userRepository.findById(student.getId()).orElseThrow().isActive()).isTrue();
    }

    /**
     * The winner holds the lower account row while the other request arrives. A request that locked the higher row
     * before waiting for the lower one would deadlock with the winner's second lock.
     */
    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void twoAdminsDeactivatingEachOtherHaveOneWinnerAndNoDeadlock(boolean lowerIdWins) {
        SecurityUserDetails lower = newAdmin();
        SecurityUserDetails higher = newAdmin();
        SecurityUserDetails winner = lowerIdWins ? lower : higher;
        SecurityUserDetails loser = lowerIdWins ? higher : lower;

        assertHttpError(() -> withRowLock(jdbc, "users",
                pause -> readCommitted(transactionManager).executeWithoutResult(status -> {
                    userRepository.findWithWriteLockById(lower.getUserId()).orElseThrow();
                    pause.run();
                    adminUserService.deactivate(winner, loser.getUserId(), "Concurrent admin decision", null);
                }),
                () -> adminUserService.deactivate(loser, winner.getUserId(), "Concurrent admin decision", null)),
                401, FriendlyErrorMessageResolver.SESSION_EXPIRED);

        User winnerSaved = userRepository.findById(winner.getUserId()).orElseThrow();
        User loserSaved = userRepository.findById(loser.getUserId()).orElseThrow();
        assertThat(winnerSaved.isActive()).isTrue();
        assertThat(loserSaved.isActive()).isFalse();
        assertThat(winnerSaved.getSessionVersion()).isZero();
        assertThat(loserSaved.getSessionVersion()).isEqualTo(1L);
        assertThat(jdbc.queryForObject("select count(*) from audit_logs "
                        + "where action_type = 'ADMIN_USER_DEACTIVATE' and target_id in (?, ?)",
                Long.class, lower.getUserId(), higher.getUserId())).isEqualTo(1L);
    }

    private SecurityUserDetails newAdmin() {
        User seededAdmin = user(ADMIN_EMAIL);
        User admin = new User();
        admin.setEmail(uniqueEmail("concurrent-admin"));
        admin.setDisplayName("Concurrency test admin");
        admin.setPasswordHash(seededAdmin.getPasswordHash());
        admin.setRoles(new HashSet<>(seededAdmin.getRoles()));
        User saved = userRepository.save(admin);
        testAdmins.add(saved.getId());
        return signedIn(saved);
    }

    private void setStudentActive(boolean active) {
        new TransactionTemplate(transactionManager).executeWithoutResult(status ->
                userRepository.findById(student.getId()).orElseThrow().setActive(active));
    }

    private void changeAccountStatus(SecurityUserDetails admin, Long userId, boolean active) {
        if (active) adminUserService.reactivate(admin, userId, "Concurrent reactivation", null);
        else adminUserService.deactivate(admin, userId, "Concurrent deactivation", null);
    }

    private void ageConfirmationLinks() {
        jdbc.update("update email_confirmation_tokens set created_at = ? where user_id = ?",
                Timestamp.valueOf(LocalDateTime.now().minusMinutes(2)), student.getId());
    }

    /** A link that confirms the account's own address; returns its raw token. */
    private String createSignupLink() {
        String raw = SecureTokens.newHexToken();
        EmailConfirmationToken token = new EmailConfirmationToken();
        token.initialize(student, SecureTokens.sha256Hex(raw), LocalDateTime.now().plusHours(1));
        token.setEmail(student.getEmail());
        emailConfirmationTokenRepository.save(token);
        return raw;
    }

    /** A link that changes the account's address to {@code newEmail}; returns its raw token. */
    private String createChangeLink(String newEmail) {
        String raw = SecureTokens.newHexToken();
        EmailChangeToken token = new EmailChangeToken();
        token.initialize(student, SecureTokens.sha256Hex(raw), LocalDateTime.now().plusHours(1));
        token.setNewEmail(newEmail);
        emailChangeTokenRepository.save(token);
        return raw;
    }

    private void confirmChange(String raw) {
        accountEmailService.confirm(raw, "203.0.113.123");
    }

    private void confirmEmail(boolean signup, String raw) {
        if (signup) emailConfirmationService.confirm(raw);
        else confirmChange(raw);
    }

    private void readEmailLink(boolean signup, String hash) {
        if (signup) {
            emailConfirmationTokenRepository.findByTokenHash(hash).orElseThrow();
        } else {
            emailChangeTokenRepository.findByTokenHash(hash).orElseThrow();
        }
    }

    private void updateProfile() {
        authService.updateProfile(principal, new UpdateProfileRequest("Updated profile", "ms"));
    }

    /** The admins' "Daily summary" e-mail: learners have no e-mail switch. */
    private void updatePreferences() {
        accountService.updatePreferences(principal, new NotificationPreferencesDto(false));
    }

    /** The account becomes an admin's, whose Account page has the e-mail switch. */
    private void makeAdmin() {
        jdbc.update("update user_roles set role_id = (select id from roles where name = 'ADMIN') where user_id = ?",
                student.getId());
        testAdmins.add(student.getId());
        student = user(student.getEmail());
        principal = signedIn(student);
    }

    /** Pause an ordinary managed-entity read before another request commits, then let the first request save. */
    private void withEarlierAccountRead(Runnable delayedSave, Runnable concurrentSave) throws Exception {
        withEarlierRead(transactionManager, () -> userRepository.findWithRolesById(student.getId()).orElseThrow(),
                delayedSave, concurrentSave);
    }
}
