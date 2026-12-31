package com.example.aichinese.service.account;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.UNAUTHORIZED;

import java.time.Duration;
import java.time.LocalDateTime;

import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.EmailProperties;
import com.example.aichinese.dto.auth.AuthResponse;
import com.example.aichinese.dto.auth.AuthSessionResponse;
import com.example.aichinese.dto.auth.ChangePasswordRequest;
import com.example.aichinese.dto.auth.CurrentUserResponse;
import com.example.aichinese.dto.auth.ForgotPasswordRequest;
import com.example.aichinese.dto.auth.LinkTokenResponse;
import com.example.aichinese.dto.auth.LoginRequest;
import com.example.aichinese.dto.auth.RefreshTokenIssue;
import com.example.aichinese.dto.auth.RegisterStudentRequest;
import com.example.aichinese.dto.auth.ResetPasswordRequest;
import com.example.aichinese.dto.auth.SessionResponse;
import com.example.aichinese.dto.auth.UpdateProfileRequest;
import com.example.aichinese.entity.PasswordResetToken;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.exception.RetryLaterException;
import com.example.aichinese.repository.AdminInviteRepository;
import com.example.aichinese.repository.EmailChangeTokenRepository;
import com.example.aichinese.repository.PasswordResetTokenRepository;
import com.example.aichinese.repository.RoleRepository;
import com.example.aichinese.repository.StudentProfileRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.JwtService;
import com.example.aichinese.security.LoginAttemptLimiter;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.TransactionalEmailDispatcher;
import com.example.aichinese.util.AfterCommit;
import com.example.aichinese.util.LanguageCodes;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import lombok.AccessLevel;
import lombok.Getter;
import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class AuthService {

    public static final String ACTION_ACCOUNT_CREATED = "ACCOUNT_CREATED";
    private static final Duration RESET_TOKEN_TTL = Duration.ofMinutes(60);
    private static final String GENERIC_RESET_TOKEN_INVALID_MESSAGE =
            "Reset token is invalid or has already been used.";
    private static final String CURRENT_PASSWORD_INCORRECT = "Current password is incorrect.";

    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final StudentProfileRepository studentProfileRepository;
    private final PasswordResetTokenRepository passwordResetTokenRepository;
    private final EmailChangeTokenRepository emailChangeTokenRepository;
    private final AdminInviteRepository adminInviteRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final RefreshTokenService refreshTokenService;
    private final LoginAttemptLimiter loginAttemptLimiter;
    private final AuditLogService auditLogService;
    private final TransactionalEmailDispatcher transactionalEmailDispatcher;
    private final EmailProperties emailProperties;
    private final EmailConfirmationService emailConfirmationService;
    private final PrivacyLedger privacy;
    private final AdminFactors factors;
    private final CurrentAccount currentAccount;
    private final EntityManager entityManager;

    /** Lazily encoded once with the active PasswordEncoder so unknown-email logins match real BCrypt timing. */
    @Getter(value = AccessLevel.PRIVATE, lazy = true)
    private final String dummyPasswordHash = passwordEncoder.encode("timing-parity-placeholder");

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LinkTokenResponse registerStudent(RegisterStudentRequest request, String clientIp) {
        privacy.requireVersion(request.policyVersion());
        validatePasswords(request.password(), request.confirmPassword());
        String email = request.email();
        AccountGuards.requireUnregisteredEmail(userRepository, email);
        // Pre-encode before acquiring row locks so BCrypt(12) never holds write locks on admin_invites or users.
        String encodedPassword = passwordEncoder.encode(request.password());
        // Cancel any open admin invite before claiming the address in users (global lock order: admin_invites -> users).
        boolean inviteCancelled = adminInviteRepository.cancelOpenForEmail(email, LocalDateTime.now()) > 0;
        User savedUser = createAccountWithEncodedPassword(request.fullName(), email, encodedPassword,
                LanguageCodes.normalizeOrDefault(request.preferredLanguage()), RoleName.STUDENT);

        StudentProfile profile = new StudentProfile();
        profile.setUser(savedUser);
        studentProfileRepository.save(profile);
        privacy.record(savedUser, "AGE18_TERMS_NOTICE", "ACCEPT", savedUser.getPreferredLanguage());
        // An unverified learner can start immediately, including when confirmation email is disabled.
        emailConfirmationService.sendFirstLink(savedUser);
        auditUser(savedUser, ACTION_ACCOUNT_CREATED, "User created a learner account.");
        if (inviteCancelled) {
            // It leaves the pending invites without an admin's doing: say why where an admin looks.
            auditUser(savedUser, AuditLogService.ACTION_INVITE_CANCELLED,
                    "The admin invite to this address was cancelled: the address now belongs to a learner account.");
        }

        liftSignInPause(savedUser, clientIp);
        return new LinkTokenResponse(savedUser.getEmail());
    }

    /**
     * Attempts on an address without an account count too. Once it has one, its owner is told to sign in with the
     * password just chosen, which must work at once on that device (as after a reset).
     */
    public void liftSignInPause(User user, String clientIp) {
        String email = user.getEmail();
        AfterCommit.run(() -> loginAttemptLimiter.recordSuccess(email, clientIp));
    }

    /**
     * Creates an active account of one role for a lower-case address not registered yet (used by bootstrap seeding;
     * callers taking row locks pre-encode the password and call {@link #createAccountWithEncodedPassword}).
     */
    @Transactional
    public User createAccount(String fullName, String email, String password, String language, RoleName roleName) {
        return createAccountWithEncodedPassword(fullName, email, passwordEncoder.encode(password), language, roleName);
    }

    /** Same as {@link #createAccount} when the caller pre-encoded the password before taking row locks. */
    @Transactional
    public User createAccountWithEncodedPassword(
            String fullName, String email, String encodedPassword, String language, RoleName roleName) {
        AccountGuards.requireUnregisteredEmail(userRepository, email);

        User user = new User();
        user.setDisplayName(fullName);
        user.setEmail(email);
        user.setPasswordHash(encodedPassword);
        user.setPreferredLanguage(language);
        user.getRoles().add(roleRepository.findByName(roleName)
                .orElseThrow(() -> new IllegalStateException(roleName + " role is not available.")));
        return userRepository.save(user);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AuthSessionResponse login(LoginRequest request, String clientIp) {
        String email = request.email();
        requireNotLockedOut(email, clientIp);

        // Verify BCrypt before locking the account row so repeated wrong passwords cannot hold write locks.
        User user = userRepository.findByEmail(email).orElse(null);
        if (user == null) {
            passwordEncoder.matches(request.password(), getDummyPasswordHash());
            throw invalidCredentials(email, clientIp);
        }
        String checkedHash = user.getPasswordHash();
        if (!passwordEncoder.matches(request.password(), checkedHash)) {
            throw invalidCredentials(email, clientIp);
        }

        // Lock and refresh before checking lockout/availability and issuing a session, so concurrent lockout, email,
        // password or status changes committed while BCrypt ran are observed under the write lock.
        entityManager.refresh(user, LockModeType.PESSIMISTIC_WRITE);
        requireNotLockedOut(email, clientIp);
        if (!email.equals(user.getEmail())) {
            throw invalidCredentials(email, clientIp);
        }
        if (!checkedHash.equals(user.getPasswordHash())
                && !passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            throw invalidCredentials(email, clientIp);
        }
        // FRAUTH05: reveal "unavailable" only after the password matched, without counting a failed attempt.
        AccountGuards.requireAvailable(user);

        boolean admin = user.orderedRoleNames().anyMatch(RoleName.ADMIN::equals);
        boolean verified = admin && factors.signIn(user, request.otp());
        RefreshTokenIssue refreshToken = refreshTokenService.issue(user, request.keepSignedIn() && !verified, verified);
        liftSignInPause(user, clientIp);
        return sessionWithAccessToken(user, refreshToken);
    }

    public AuthSessionResponse refreshSession(String rawRefreshToken) {
        RefreshTokenService.RefreshSession refreshed = refreshTokenService.rotate(rawRefreshToken);
        return sessionWithAccessToken(refreshed.user(), refreshed.refreshToken());
    }

    @Transactional(readOnly = true)
    public CurrentUserResponse getCurrentUser(SecurityUserDetails currentUser) {
        return currentUserResponse(currentAccount.require(currentUser));
    }

    private CurrentUserResponse currentUserResponse(User user) {
        return new CurrentUserResponse(
                user.getId(),
                user.getDisplayName(),
                user.getEmail(),
                user.getPreferredLanguage(),
                user.orderedRoleNames().map(RoleName::name).toList(),
                studentProfileRepository.findSummaryByUser(user).orElse(null));
    }

    /**
     * "Sign out" (Account › This device): ends this browser's session only (its refresh cookie and access tokens); the
     * account's other devices stay signed in. A password change or account deletion always ends every session.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void logout(SecurityUserDetails currentUser) {
        User user = currentAccount.findById(currentUser.getUserId());
        entityManager.refresh(user, LockModeType.PESSIMISTIC_WRITE);
        // Guard against stale tokens: an account deactivated, deleted, or whose session version already moved on
        // must not have a newer session invalidated or a spurious LOGOUT entry recorded.
        if (!AccountGuards.isAvailable(user) || user.getSessionVersion() != currentUser.getSessionVersion()) {
            return;
        }
        if (refreshTokenService.endSession(user, currentUser.getSessionId()) > 0) {
            auditUser(user, "LOGOUT", "User signed out of this browser; other sessions stay signed in.");
        }
    }

    /** When this browser's session started (Account › This device: "signed in since 12 May"). */
    @Transactional(readOnly = true)
    public SessionResponse currentSession(SecurityUserDetails currentUser) {
        return new SessionResponse(refreshTokenService.sessionStartedAt(currentUser.getUserId(), currentUser.getSessionId()));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void forgotPassword(ForgotPasswordRequest request) {
        String email = request.email();
        User user = userRepository.findByEmail(email).orElse(null);
        if (user == null) {
            return;
        }
        entityManager.refresh(user, LockModeType.PESSIMISTIC_WRITE);
        // Deactivated or deleted accounts receive no reset link, with the same non-enumerating response.
        if (!email.equals(user.getEmail()) || !AccountGuards.isAvailable(user)) {
            return;
        }

        LocalDateTime now = LocalDateTime.now();
        passwordResetTokenRepository.retireOpenTokensForUser(user.getId(), now);

        String rawToken = SecureTokens.newHexToken();
        PasswordResetToken token = new PasswordResetToken();
        token.initialize(user, SecureTokens.sha256Hex(rawToken), now.plus(RESET_TOKEN_TTL));
        passwordResetTokenRepository.save(token);

        String resetLink = emailProperties.passwordPageLink("token", rawToken);

        transactionalEmailDispatcher.enqueuePasswordReset(user, resetLink);

        auditUser(user, "PASSWORD_RESET_REQUESTED", "Password reset token issued.");
    }

    /**
     * The reset page asks whether its link still works before showing the form: the account address, or the reason
     * the link no longer works (the same messages as a reset with that token).
     */
    @Transactional(readOnly = true)
    public LinkTokenResponse checkResetToken(String rawToken) {
        return new LinkTokenResponse(findUsableResetToken(rawToken).getUser().getEmail());
    }

    /**
     * Sets the new password from a valid link, which also confirms the address it was mailed to. Every session is signed
     * out, and the sign-in pause of the address on the device that reset is lifted: the sign-in page offers the reset as
     * the way out of that pause.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void resetPassword(ResetPasswordRequest request, String clientIp) {
        validatePasswords(request.password(), request.confirmPassword());

        // Check token usability and encode the new password before acquiring row write locks so BCrypt(12) never holds locks.
        PasswordResetToken token = findUsableResetToken(request.token());
        User user = token.getUser();
        String encodedPassword = passwordEncoder.encode(request.password());

        entityManager.refresh(user, LockModeType.PESSIMISTIC_WRITE);
        if (!AccountGuards.isAvailable(user)) {
            throw new ResponseStatusException(BAD_REQUEST, GENERIC_RESET_TOKEN_INVALID_MESSAGE);
        }
        entityManager.refresh(token, LockModeType.PESSIMISTIC_WRITE);
        requireResetTokenUnusedAndUnexpired(token);
        if (user.orderedRoleNames().anyMatch(RoleName.ADMIN::equals) && factors.enrolled(user.getId())) {
            factors.signIn(user, request.otp());
            factors.event(user, "ADMIN_PASSWORD_RESET");
        }
        LocalDateTime now = LocalDateTime.now();

        if (passwordResetTokenRepository.consumeActiveToken(token.getId(), now) != 1) {
            throw new ResponseStatusException(BAD_REQUEST, GENERIC_RESET_TOKEN_INVALID_MESSAGE);
        }

        user.setPasswordHash(encodedPassword);
        refreshTokenService.invalidateSessions(user);
        // An e-mail change asked for with the old password must not go through after it was replaced.
        emailChangeTokenRepository.retireOpenTokensForUser(user.getId(), now);
        liftSignInPause(user, clientIp);

        auditUser(user, "PASSWORD_RESET_COMPLETED", "Password reset completed via valid token.");
        emailConfirmationService.confirmByPasswordReset(user, now);
    }

    /**
     * Applies the supplied profile fields to the locked account. Its preferred language also governs e-mail delivery.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public CurrentUserResponse updateProfile(SecurityUserDetails currentUser, UpdateProfileRequest request) {
        if (request.displayName() == null && request.preferredLanguage() == null) {
            throw new ResponseStatusException(BAD_REQUEST, "Provide a display name or preferred language.");
        }
        User user = currentAccount.lock(currentUser);
        boolean nameChanged = request.displayName() != null && !request.displayName().equals(user.getDisplayName());
        // Compare only the edited field, inside the lock. A retry after a lost reply can already match.
        if (nameChanged && request.expectedDisplayName() != null
                && !request.expectedDisplayName().equals(user.getDisplayName())) {
            throw new ResponseStatusException(CONFLICT, "Your name changed. Review the latest name before saving.");
        }
        boolean languageChanged = request.preferredLanguage() != null
                && !request.preferredLanguage().equals(user.getPreferredLanguage());
        // The entry keeps the name from before the change: account deletion looks for it in the texts that stay.
        AuditTarget before = AuditTarget.user(user);
        if (nameChanged) {
            user.setDisplayName(request.displayName());
        }
        if (languageChanged) {
            user.setPreferredLanguage(request.preferredLanguage());
        }
        if (nameChanged || languageChanged) {
            auditLogService.record(user, "PROFILE_UPDATED", before, null,
                    "User updated their display name or preferred language.");
        }
        return currentUserResponse(user);
    }

    /**
     * FRAUTH08: verifies the current password, stores the new BCrypt hash, bumps the session
     * version and revokes every refresh token (other sessions stop working) and returns a fresh
     * session for the caller, which keeps the "Keep me signed in" choice of the caller's sign-in.
     * Earlier recovery and email-change links expire with the old password.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AuthSessionResponse changePassword(
            SecurityUserDetails currentUser,
            ChangePasswordRequest request,
            String clientIp) {
        validatePasswords(request.newPassword(), request.confirmPassword());
        if (request.newPassword().equals(request.currentPassword())) {
            throw new ResponseStatusException(BAD_REQUEST, "New password must be different from the current password.");
        }
        // Verify session liveness, current password and encode the new one before locking so BCrypt work never holds
        // the account row lock.
        String checkedHash = verifyCurrentPasswordUnlocked(currentUser, request.currentPassword(), clientIp);
        String encodedNewPassword = passwordEncoder.encode(request.newPassword());

        User user = lockAndRecheckCurrentPassword(currentUser, request.currentPassword(), clientIp, checkedHash);
        user.setPasswordHash(encodedNewPassword);
        refreshTokenService.invalidateSessions(user);
        LocalDateTime now = LocalDateTime.now();
        passwordResetTokenRepository.retireOpenTokensForUser(user.getId(), now);
        emailChangeTokenRepository.retireOpenTokensForUser(user.getId(), now);

        auditUser(user, "PASSWORD_CHANGED", "User changed their password; other sessions were signed out.");

        // A session signed in without "Keep me signed in" (a shared computer) must not come back persistent.
        boolean protectedAdmin = currentUser.hasRole(RoleName.ADMIN) && factors.enrolled(user.getId());
        if (protectedAdmin) factors.event(user, "ADMIN_PASSWORD_CHANGED");
        return sessionWithAccessToken(user, refreshTokenService.issue(user, currentUser.isPersistentSession(), protectedAdmin));
    }

    /**
     * The signed-in account, write-locked and still available, once its current password is confirmed (e-mail changes;
     * {@link #changePassword} calls the unlocked-check and lock-recheck helpers directly around encoding the new
     * password). Wrong current passwords are limited and their lockout audited like sign-in.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public User requireCurrentPassword(SecurityUserDetails currentUser, String currentPassword, String clientIp) {
        String checkedHash = verifyCurrentPasswordUnlocked(currentUser, currentPassword, clientIp);
        return lockAndRecheckCurrentPassword(currentUser, currentPassword, clientIp, checkedHash);
    }

    /**
     * Verifies session liveness, lockout and BCrypt before taking the row lock so neither revoked sessions nor wrong
     * passwords hold write locks, and revoked sessions cannot trigger account lockout.
     */
    private String verifyCurrentPasswordUnlocked(SecurityUserDetails currentUser, String currentPassword, String clientIp) {
        User user = currentAccount.require(currentUser);
        requireNotLockedOut(user.getEmail(), clientIp);
        checkCurrentPassword(currentPassword, user.getPasswordHash(), user.getEmail(), clientIp);
        return user.getPasswordHash();
    }

    private User lockAndRecheckCurrentPassword(
            SecurityUserDetails currentUser, String currentPassword, String clientIp, String checkedHash) {
        User user = currentAccount.lock(currentUser);
        requireNotLockedOut(user.getEmail(), clientIp);
        if (!checkedHash.equals(user.getPasswordHash())) {
            checkCurrentPassword(currentPassword, user.getPasswordHash(), user.getEmail(), clientIp);
        }
        liftSignInPause(user, clientIp);
        return user;
    }

    private void checkCurrentPassword(String supplied, String hash, String email, String clientIp) {
        if (!passwordEncoder.matches(supplied, hash)) {
            recordLoginFailure(email, clientIp);
            throw new ResponseStatusException(BAD_REQUEST, CURRENT_PASSWORD_INCORRECT);
        }
    }

    private void requireNotLockedOut(String email, String clientIp) {
        Duration retryAfter = loginAttemptLimiter.retryAfter(email, clientIp);
        if (!retryAfter.isZero()) {
            throw new RetryLaterException(FriendlyErrorMessageResolver.TOO_MANY_WRONG_PASSWORDS, retryAfter);
        }
    }

    /** Sign-up, password reset and change, and an accepted admin invite: the password typed twice must match. */
    public static void validatePasswords(String password, String confirmPassword) {
        if (!password.equals(confirmPassword)) {
            throw new ResponseStatusException(BAD_REQUEST, "Confirm password does not match.");
        }
    }

    private AuthSessionResponse sessionWithAccessToken(User user, RefreshTokenIssue refreshToken) {
        return new AuthSessionResponse(
                new AuthResponse(jwtService.generateToken(user, refreshToken.persistent(), refreshToken.sessionId())),
                refreshToken);
    }

    /** The token of a link that still works: its account is available, and it is neither used nor expired. */
    private PasswordResetToken findUsableResetToken(String rawToken) {
        PasswordResetToken token = passwordResetTokenRepository.findByTokenHash(SecureTokens.sha256Hex(rawToken))
                .filter(found -> AccountGuards.isAvailable(found.getUser()))
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, GENERIC_RESET_TOKEN_INVALID_MESSAGE));
        requireResetTokenUnusedAndUnexpired(token);
        return token;
    }

    private static void requireResetTokenUnusedAndUnexpired(PasswordResetToken token) {
        if (token.getUsedAt() != null) {
            throw new ResponseStatusException(BAD_REQUEST, "Reset token has already been used.");
        }
        if (!token.getExpiresAt().isAfter(LocalDateTime.now())) {
            throw new ResponseStatusException(BAD_REQUEST, "Reset token has expired. Please request a new one.");
        }
    }

    /** A failed sign-in counts against the address and client, with one answer whether or not the account exists. */
    private ResponseStatusException invalidCredentials(String email, String clientIp) {
        recordLoginFailure(email, clientIp);
        return new ResponseStatusException(UNAUTHORIZED, FriendlyErrorMessageResolver.INVALID_CREDENTIALS);
    }

    private void auditUser(User user, String actionType, String description) {
        auditLogService.safeRecord(user, actionType, AuditLogService.TARGET_USER, user.getId(), description);
    }

    private void recordLoginFailure(String email, String clientIp) {
        if (loginAttemptLimiter.recordFailure(email, clientIp)) {
            org.slf4j.LoggerFactory.getLogger(AuthService.class).warn("MS_ADMIN_SECURITY event=LOGIN_LOCKOUT");
            // The lockout survives the rejected request, so its audit must survive rollback too.
            auditLogService.safeRecordInNewTransaction("LOGIN_LOCKOUT", AuditLogService.TARGET_USER,
                    "Login lockout engaged after repeated failed attempts.");
        }
    }
}
