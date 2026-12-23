package com.example.aichinese.service.account;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.UploadedFile;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.AdminInviteRepository;
import com.example.aichinese.repository.AiChatMessageRepository;
import com.example.aichinese.repository.AiChatSessionRepository;
import com.example.aichinese.repository.AiPracticeCheckRepository;
import com.example.aichinese.repository.AiResponseReportRepository;
import com.example.aichinese.repository.AuditLogRepository;
import com.example.aichinese.repository.EmailChangeTokenRepository;
import com.example.aichinese.repository.EmailConfirmationTokenRepository;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.repository.LearningPlanStepRepository;
import com.example.aichinese.repository.OperationReceiptRepository;
import com.example.aichinese.repository.PasswordResetTokenRepository;
import com.example.aichinese.repository.SupportMessageRepository;
import com.example.aichinese.repository.SupportRequestRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.repository.XiaomeiMemoryNoteRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.FileStorageService;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.RefreshTokenService;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.admin.AdminInviteService;
import com.example.aichinese.service.support.SupportService;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.TextUtils;

import lombok.AccessLevel;
import lombok.Getter;
import lombok.RequiredArgsConstructor;

/**
 * A learner deletes their own account. The user row stays, because learning records and audit entries point to it, but
 * it is anonymised and can never sign in again; the personal data the account owns is removed: name and e-mail,
 * notifications, support requests with their screenshots (plus unlinked public Help-page support requests and
 * unaccepted admin invites for that address when the account's e-mail is verified), pending e-mail changes and
 * confirmation links, SparkBot chat transcripts and practice checks, the learning goal in the learner's own words (and
 * what SparkBot wrote from it) and what Xiaomei remembered about the learner.
 * Other people stop seeing the name too (the Privacy notice and the delete dialog promise it): the notifications admins
 * got about the account's AI reports and support requests are deleted, and the audit entries keep what happened but
 * lose the account's e-mail and name and the subjects of its support requests. Learning-plan AI reports are deleted,
 * while other AI reports stay in the admins' queue with learner-written notes and prompt snapshots cleared and no
 * longer naming the learner. Admin accounts are deactivated by another admin instead.
 */
@Service
@RequiredArgsConstructor
public class AccountDeletionService {

    /** Shown translated on the admin pages (frontend utils/accountName.ts). */
    public static final String DELETED_NAME = "Deleted account";
    private static final int REQUEST_BATCH_SIZE = 500;

    private final UserRepository userRepository;
    private final SupportRequestRepository supportRequestRepository;
    private final SupportMessageRepository supportMessageRepository;
    private final NotificationService notificationService;
    private final EmailChangeTokenRepository emailChangeTokenRepository;
    private final EmailConfirmationTokenRepository emailConfirmationTokenRepository;
    private final LearningPlanRepository learningPlanRepository;
    private final LearningPlanStepRepository learningPlanStepRepository;
    private final PasswordResetTokenRepository passwordResetTokenRepository;
    private final FileStorageService fileStorageService;
    private final RefreshTokenService refreshTokenService;
    private final PasswordEncoder passwordEncoder;
    private final AuditLogService auditLogService;
    private final AuditLogRepository auditLogRepository;
    private final AiChatMessageRepository aiChatMessageRepository;
    private final AiChatSessionRepository aiChatSessionRepository;
    private final AiPracticeCheckRepository aiPracticeCheckRepository;
    private final AiResponseReportRepository aiResponseReportRepository;
    private final AdminInviteRepository adminInviteRepository;
    private final XiaomeiMemoryNoteRepository xiaomeiMemoryNoteRepository;
    private final CurrentAccount currentAccount;
    private final OperationReceiptRepository operationReceiptRepository;
    /** Lazily initialized per-process random unrecoverable hash so deletion never burns BCrypt CPU under row locks. */
    @Getter(value = AccessLevel.PRIVATE, lazy = true)
    private final String deletedAccountPasswordHash = passwordEncoder.encode(SecureTokens.newRawToken());

    /**
     * Read committed: once the account's lock is held, the deletion reads what committed while it was awaited. An
     * account deactivated, deleted or signed out meanwhile is left as it is: the request's session no longer holds.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void delete(SecurityUserDetails currentUser, String confirmEmail) {
        String replacementPasswordHash = getDeletedAccountPasswordHash();
        User user = currentAccount.lock(currentUser);
        if (!user.getEmail().equals(TextUtils.normalizeEmail(confirmEmail))) {
            throw new ResponseStatusException(BAD_REQUEST, "The email address you typed doesn't match your account.");
        }
        if (user.requirePrimaryRole() == RoleName.ADMIN) {
            throw new ResponseStatusException(
                    BAD_REQUEST, "Admin accounts can't be deleted. Another admin can deactivate this account.");
        }

        Long userId = user.getId();
        String email = user.getEmail();
        String identifiers = identifierPattern(user);
        boolean emailVerified = user.getEmailVerifiedAt() != null;
        List<Long> requestIds = removeSupportRequests(userId, email, emailVerified);
        if (emailVerified) {
            adminInviteRepository.deleteUnacceptedByEmail(email);
        }
        List<Long> reportIds = aiResponseReportRepository.findIdsByStudentUserId(userId);
        notificationService.deleteForAccount(userId, requestIds, reportIds);
        if (!reportIds.isEmpty()) {
            aiResponseReportRepository.deleteByStudentUserIdAndFeatureKey(userId, AiFeatureKey.LEARNING_PLAN);
            aiResponseReportRepository.clearPersonalTextByStudentUserId(userId, identifiers);
        }
        emailChangeTokenRepository.deleteByUserId(userId);
        emailConfirmationTokenRepository.deleteByUserId(userId);
        operationReceiptRepository.eraseForAccount(userId);
        learningPlanRepository.clearOwnWords(userId);
        learningPlanStepRepository.clearStepReasons(userId);
        // What Xiaomei remembered about the learner, their SparkBot chat transcripts and practice checks go too.
        xiaomeiMemoryNoteRepository.deleteByStudentUserId(userId);
        aiPracticeCheckRepository.deleteByStudentUserId(userId);
        aiChatMessageRepository.deleteBySessionUserId(userId);
        aiChatSessionRepository.deleteByUserId(userId);
        LocalDateTime now = LocalDateTime.now();
        passwordResetTokenRepository.retireOpenTokensForUser(userId, now);
        anonymiseAuditTrail(userId, email, identifiers, emailVerified);

        // Reloaded: the bulk deletes above cleared the persistence context.
        User account = userRepository.findById(userId).orElseThrow();
        account.setEmail(AccountGuards.deletedAccountEmail(userId));
        account.setDisplayName(DELETED_NAME);
        account.setPasswordHash(replacementPasswordHash);
        account.setActive(false);
        account.setDeletedAt(now);
        refreshTokenService.removeSessions(account);
        auditLogService.record(account, "ACCOUNT_DELETED", AuditTarget.user(account), null,
                "The owner deleted the learner account; its personal data was removed.");
    }

    /** Match an address or display name literally. A short Latin name such as Li must leave "listen" intact. */
    private static String identifierPattern(User user) {
        String email = user.getEmail();
        String address = Pattern.quote(email);
        String name = TextUtils.trimToNull(user.getDisplayName());
        if (name == null) {
            return address;
        }
        String before = isLatinLetterOrDigit(name.codePointAt(0)) ? "(?<![\\p{Latin}\\p{N}])" : "";
        String after = isLatinLetterOrDigit(name.codePointBefore(name.length())) ? "(?![\\p{Latin}\\p{N}])" : "";
        String displayName = before + Pattern.quote(name) + after;
        // A display name may contain the email, or be the part before its @. Match the longer identifier first.
        return name.length() > email.length() ? displayName + "|" + address : address + "|" + displayName;
    }

    private static boolean isLatinLetterOrDigit(int codePoint) {
        return Character.UnicodeScript.of(codePoint) == Character.UnicodeScript.LATIN || Character.isDigit(codePoint);
    }

    /**
     * The account's own requests go with their messages and screenshots; when the account's address is verified,
     * unlinked requests sent from that address on the public Help page (often "I can't sign in", written while signed
     * out) are removed too. Unverified accounts never remove unlinked visitor requests.
     */
    private List<Long> removeSupportRequests(Long userId, String email, boolean emailVerified) {
        List<Long> sentIds = emailVerified
                ? supportRequestRepository.findIdsSentBy(userId, email)
                : supportRequestRepository.findIdsByRequesterId(userId);
        // Locked before their messages are read. The account's lock already keeps support writes off its own requests,
        // but none guards a visitor's request: a support reply either committed first and goes with the request, or
        // waits for this lock and then finds the request gone (instead of adding a message the delete then trips over).
        List<Long> requestIds = new ArrayList<>(sentIds.size());
        PaginationUtils.forEachBatch(sentIds, REQUEST_BATCH_SIZE,
                batch -> requestIds.addAll(supportRequestRepository.lockIdsInOrder(batch)));
        List<UploadedFile> screenshots = new ArrayList<>();
        PaginationUtils.forEachBatch(requestIds, REQUEST_BATCH_SIZE, batch -> {
            screenshots.addAll(supportMessageRepository.findAttachmentsByRequestIdIn(batch));
            // Keep the request number in the audit log, without the subject, before deleting the request.
            auditLogRepository.anonymiseSupportTargetLabels(SupportService.TARGET_TYPE, batch);
            supportMessageRepository.deleteByRequestIdIn(batch);
            supportRequestRepository.deleteAllByIdInBatch(batch);
        });
        fileStorageService.deleteSupportScreenshots(screenshots);
        return requestIds;
    }

    /**
     * Audit entries keep what happened and the account id while losing the account's e-mail (as actor) and name (as
     * target label, and in what an admin wrote about the account).
     */
    private void anonymiseAuditTrail(Long userId, String email, String identifiers, boolean emailVerified) {
        String anonymousEmail = AccountGuards.deletedAccountEmail(userId);
        auditLogRepository.anonymiseActorEmail(userId, anonymousEmail);
        auditLogRepository.anonymiseTargetLabel(AuditLogService.TARGET_USER, userId, DELETED_NAME);
        auditLogRepository.anonymiseReason(AuditLogService.TARGET_USER, userId, identifiers);
        if (emailVerified) {
            auditLogRepository.anonymiseTargetLabelByEmail(AdminInviteService.TARGET_TYPE, email, anonymousEmail);
        }
    }
}
