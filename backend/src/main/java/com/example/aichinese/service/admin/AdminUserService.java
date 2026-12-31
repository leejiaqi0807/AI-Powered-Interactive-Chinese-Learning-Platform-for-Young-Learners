package com.example.aichinese.service.admin;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.Instant;
import java.time.LocalDateTime;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.admin.AdminUserDetailResponse;
import com.example.aichinese.dto.admin.AdminUserListItemResponse;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.AuditLogRepository;
import com.example.aichinese.repository.EmailChangeTokenRepository;
import com.example.aichinese.repository.PasswordResetTokenRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.account.RefreshTokenService;
import com.example.aichinese.util.EnumLookups;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * The admin Users page: search (learners and admins), one account in detail with its own recent events, deactivating an
 * account with a reason (it is signed out at once) and reactivating it (no reason needed).
 */
@Service
@RequiredArgsConstructor
public class AdminUserService {

    public static final String ACTION_DEACTIVATE = "ADMIN_USER_DEACTIVATE";
    private static final String ACTION_REACTIVATE = "ADMIN_USER_REACTIVATE";

    private final UserRepository userRepository;
    private final AuditLogRepository auditLogRepository;
    private final AuditLogQueryService auditLogQueryService;
    private final AuditLogService auditLogService;
    private final NotificationService notificationService;
    private final RefreshTokenService refreshTokenService;
    private final PasswordResetTokenRepository passwordResetTokenRepository;
    private final EmailChangeTokenRepository emailChangeTokenRepository;
    private final AdminInviteService adminInviteService;
    private final CurrentAccount currentAccount;
    private final com.example.aichinese.service.account.AdminFactors factors;

    /** {@code keyword} matches the name or e-mail; {@code role} (STUDENT or ADMIN) and {@code active} narrow the list. */
    @Transactional(readOnly = true)
    public PageResponse<AdminUserListItemResponse> list(String keyword, String role, Boolean active, int page, int size) {
        RoleName roleName = EnumLookups.filter(RoleName.class, role, "Invalid user role filter.");
        String search = TextUtils.lowerCaseOrNull(keyword);
        return PageResponse.from(PaginationUtils.readPage(PaginationUtils.newestFirst(page, size),
                request -> userRepository.findAdminUsers(roleName, search, active, request)));
    }

    @Transactional(readOnly = true)
    public AdminUserDetailResponse get(SecurityUserDetails currentUser, Long userId) {
        return toDetail(currentUser, requireUser(userId));
    }

    /** Signs the account out now, blocks sign-in and ends every link that still leads in; the reason is audited. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminUserDetailResponse deactivate(
            SecurityUserDetails currentUser, Long userId, String reason, Instant expectedUpdatedAt) {
        User target = requireUser(userId);
        User admin = currentAccount.lockWith(currentUser, target);
        if (admin.getId().equals(target.getId())) {
            throw new ResponseStatusException(BAD_REQUEST, "You cannot deactivate your own admin account.");
        }
        if (target.getDeletedAt() != null) {
            throw new ResponseStatusException(BAD_REQUEST, "A deleted account can't be deactivated.");
        }
        requireUnchanged(target, expectedUpdatedAt);
        if (!target.isActive()) {
            return toDetail(currentUser, target);
        }

        // Both users are write-locked in id order. A legacy account cannot remove the last protected operator.
        if (target.requirePrimaryRole() == RoleName.ADMIN && factors.enrolled(target.getId())
                && !factors.recoveryReady(admin.getId())) {
            throw new ResponseStatusException(BAD_REQUEST, "Verify your administrator account first.");
        }
        target.setActive(false);
        if (target.requirePrimaryRole() == com.example.aichinese.entity.enums.RoleName.ADMIN) {
            com.example.aichinese.service.account.AdminSessions.signal("ADMIN_DISABLED");
        }
        refreshTokenService.invalidateSessions(target);
        LocalDateTime now = LocalDateTime.now();
        passwordResetTokenRepository.retireOpenTokensForUser(target.getId(), now);
        emailChangeTokenRepository.retireOpenTokensForUser(target.getId(), now);
        auditLogService.record(admin, ACTION_DEACTIVATE, AuditTarget.user(target), reason,
                "Admin deactivated the account: signed out, sign-in blocked.");
        if (target.requirePrimaryRole() == RoleName.ADMIN) {
            adminInviteService.cancelSentBy(target, admin);
        }
        userRepository.flush();
        return toDetail(currentUser, target);
    }

    /**
     * Lets the account sign in again. It runs at once and needs no reason, since it is easy to take back; a
     * {@code reason} that is given is audited.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminUserDetailResponse reactivate(
            SecurityUserDetails currentUser, Long userId, String reason, Instant expectedUpdatedAt) {
        User target = requireUser(userId);
        User admin = currentAccount.lockWith(currentUser, target);
        if (target.getDeletedAt() != null) {
            throw new ResponseStatusException(BAD_REQUEST, "A deleted account can't be reactivated.");
        }
        requireUnchanged(target, expectedUpdatedAt);
        if (target.isActive()) {
            return toDetail(currentUser, target);
        }

        target.setActive(true);
        if (target.requirePrimaryRole() == com.example.aichinese.entity.enums.RoleName.ADMIN) {
            com.example.aichinese.service.account.AdminSessions.signal("ADMIN_REACTIVATED");
        }
        notificationService.safeCreateNotification(
                target,
                NotificationService.draft(
                        NotificationType.SYSTEM,
                        "Your account is active again",
                        "An admin reactivated your account. Welcome back.",
                        AuditLogService.TARGET_USER,
                        target.getId(),
                        null));
        auditLogService.record(admin, ACTION_REACTIVATE, AuditTarget.user(target), reason,
                "Admin reactivated the account; it can sign in again.");
        userRepository.flush();
        return toDetail(currentUser, target);
    }

    private static void requireUnchanged(User target, Instant expectedUpdatedAt) {
        if (!target.isUnchangedSince(expectedUpdatedAt)) {
            throw new ResponseStatusException(CONFLICT,
                    "This account changed. Review the latest details before changing access.");
        }
    }

    private AdminUserDetailResponse toDetail(SecurityUserDetails currentUser, User user) {
        boolean self = user.getId().equals(currentUser.getUserId());
        AdminUserDetailResponse.StatusChange deactivation = (user.isActive() || user.getDeletedAt() != null) ? null
                : auditLogRepository
                .findFirstByTargetTypeAndTargetIdAndActionTypeOrderByIdDesc(
                        AuditLogService.TARGET_USER, user.getId(), ACTION_DEACTIVATE)
                .map(AdminUserService::toStatusChange)
                .orElse(null);
        return new AdminUserDetailResponse(
                user.getId(),
                user.getDisplayName(),
                user.getEmail(),
                user.requirePrimaryRole(),
                user.isActive(),
                user.getDeletedAt() != null,
                user.getCreatedAt(),
                user.getUpdatedAt(),
                deactivation,
                self,
                auditLogQueryService.recentForAccount(user.getId()));
    }

    private static AdminUserDetailResponse.StatusChange toStatusChange(AuditLog entry) {
        return new AdminUserDetailResponse.StatusChange(
                AuditLogService.actorName(entry), entry.getReason(), entry.getCreatedAt());
    }

    private User requireUser(Long userId) {
        return userRepository.findWithRolesById(userId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "User was not found."));
    }
}
