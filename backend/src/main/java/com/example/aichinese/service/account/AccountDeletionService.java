package com.example.aichinese.service.account;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Gatherers;
import java.util.stream.Stream;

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
import com.example.aichinese.repository.AuditLogRepository.AddressRelease;
import com.example.aichinese.repository.AuditLogRepository.ConfirmedAddress;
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
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.FileStorageService;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.admin.AdminInviteService;
import com.example.aichinese.service.ai.AiResponseReportService;
import com.example.aichinese.service.support.SupportService;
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
 * what SparkBot wrote from it) and what Xiaomei remembered about the learner. Names and addresses the account had before
 * go the same way.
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
        if (!user.getEmail().equals(confirmEmail)) {
            throw new ResponseStatusException(BAD_REQUEST, "The email address you typed doesn't match your account.");
        }
        if (user.requirePrimaryRole() == RoleName.ADMIN) {
            throw new ResponseStatusException(
                    BAD_REQUEST, "Admin accounts can't be deleted. Another admin can deactivate this account.");
        }

        Long userId = user.getId();
        String identifiers = identifierPattern(user);
        List<OwnAddress> addresses = ownAddresses(user);
        List<Long> requestIds = removeSupportRequests(userId, addresses);
        addresses.forEach(address -> adminInviteRepository.deleteUnacceptedByEmail(
                address.email(), address.since(), address.until()));
        // As in an admin review, lock the reports before their notifications. Keep ids of deleted plan reports too.
        List<Long> reportIds = aiResponseReportRepository.findIdsByStudentUserId(userId);
        if (!reportIds.isEmpty()) {
            aiResponseReportRepository.deleteByStudentUserIdAndFeatureKey(userId, AiFeatureKey.LEARNING_PLAN);
            aiResponseReportRepository.clearPersonalTextByStudentUserId(userId, identifiers);
        }
        notificationService.deleteForAccount(userId, Map.of(
                SupportService.TARGET_TYPE, requestIds,
                AiResponseReportService.TARGET_TYPE, reportIds));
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
        anonymiseAuditTrail(userId, identifiers, addresses);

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

    /**
     * Visitor requests and invitations can predate signup. Go back as far as the previous owner's release of
     * this address, and stop when this account gave it up. An open end means there is no recorded boundary.
     */
    private record OwnAddress(String email, LocalDateTime since, LocalDateTime until) {
        @Override
        public String toString() {
            return "OwnAddress[since=" + since + ", until=" + until + "]";
        }

        static OwnAddress of(ConfirmedAddress address, LocalDateTime until, List<AddressRelease> releases) {
            LocalDateTime since = releases.stream()
                    .filter(release -> release.email().equals(address.email()))
                    .map(AddressRelease::at)
                    .filter(at -> !at.isAfter(address.since()))
                    .max(Comparator.naturalOrder()).orElse(null);
            return new OwnAddress(address.email(), since, until);
        }
    }

    private List<OwnAddress> ownAddresses(User user) {
        List<ConfirmedAddress> confirmed = auditLogRepository.findConfirmedAddresses(user.getId());
        if (confirmed.isEmpty() && user.getEmailVerifiedAt() == null) {
            return List.of();
        }
        List<String> emails = Stream.concat(confirmed.stream().map(ConfirmedAddress::email), Stream.of(user.getEmail()))
                .distinct().toList();
        List<AddressRelease> releases = auditLogRepository.findOtherAddressReleases(user.getId(), emails);
        List<OwnAddress> addresses = new ArrayList<>();
        for (int next = 1; next < confirmed.size(); next++) {
            addresses.add(OwnAddress.of(confirmed.get(next - 1), confirmed.get(next).since(), releases));
        }
        if (user.getEmailVerifiedAt() != null) {
            var current = new ConfirmedAddress(user.getEmail(), user.getEmailVerifiedAt());
            addresses.add(OwnAddress.of(current, null, releases));
        }
        return addresses;
    }

    /** Matches every name and address the account has had. */
    private String identifierPattern(User user) {
        Map<String, String> patterns = new HashMap<>();
        Stream.concat(Stream.of(user.getDisplayName()),
                        auditLogRepository.findTargetLabels(AuditLogService.TARGET_USER, user.getId()).stream())
                .map(TextUtils::trimToNull).filter(Objects::nonNull)
                .forEach(name -> patterns.put(name, namePattern(name)));
        Stream.concat(Stream.of(user.getEmail()), auditLogRepository.findActorEmails(user.getId()).stream())
                .forEach(address -> patterns.put(address, Pattern.quote(address)));
        // A name may contain an address or another name, or be the part before the @. Match the longest first.
        return patterns.keySet().stream().sorted(Comparator.comparingInt(String::length).reversed())
                .map(patterns::get).collect(Collectors.joining("|"));
    }

    /** A name taken literally. A short Latin one such as Li must leave "listen" intact. */
    private static String namePattern(String name) {
        String before = isLatinLetterOrDigit(name.codePointAt(0)) ? "(?<![\\p{Latin}\\p{N}])" : "";
        String after = isLatinLetterOrDigit(name.codePointBefore(name.length())) ? "(?![\\p{Latin}\\p{N}])" : "";
        return before + Pattern.quote(name) + after;
    }

    private static boolean isLatinLetterOrDigit(int codePoint) {
        return Character.UnicodeScript.of(codePoint) == Character.UnicodeScript.LATIN || Character.isDigit(codePoint);
    }

    /**
     * The account's own requests go with their messages and screenshots, and so do unlinked requests sent on the public
     * Help page (often "I can't sign in", written while signed out) from an address it confirmed. An address nobody
     * confirmed removes no visitor's request.
     */
    private List<Long> removeSupportRequests(Long userId, List<OwnAddress> addresses) {
        Set<Long> sentIds = new TreeSet<>(supportRequestRepository.findIdsByRequesterId(userId));
        addresses.forEach(address ->
                sentIds.addAll(supportRequestRepository.findVisitorIdsSentFrom(address.email(), address.since(), address.until())));
        // Locked before their messages are read. The account's lock already keeps support writes off its own requests,
        // but none guards a visitor's request: a support reply either committed first and goes with the request, or
        // waits for this lock and then finds the request gone (instead of adding a message the delete then trips over).
        List<Long> requestIds = new ArrayList<>(sentIds.size());
        sentIds.stream().gather(Gatherers.windowFixed(REQUEST_BATCH_SIZE))
                .forEach(batch -> requestIds.addAll(supportRequestRepository.lockIdsInOrder(batch)));
        List<UploadedFile> screenshots = new ArrayList<>();
        requestIds.stream().gather(Gatherers.windowFixed(REQUEST_BATCH_SIZE)).forEach(batch -> {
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
    private void anonymiseAuditTrail(Long userId, String identifiers, List<OwnAddress> addresses) {
        String anonymousEmail = AccountGuards.deletedAccountEmail(userId);
        auditLogRepository.anonymiseActorEmail(userId, anonymousEmail);
        auditLogRepository.anonymiseTargetLabel(AuditLogService.TARGET_USER, userId, DELETED_NAME);
        auditLogRepository.anonymiseReason(AuditLogService.TARGET_USER, userId, identifiers);
        addresses.forEach(address -> auditLogRepository.anonymiseTargetLabelByEmail(
                AdminInviteService.TARGET_TYPE, address.email(), address.since(), address.until(), anonymousEmail));
    }
}
