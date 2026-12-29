package com.example.aichinese.service.ai;

import static com.example.aichinese.util.PersonalDataRedactor.sanitizeAndRedact;
import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.ai.AdminAiResponseReportResponse;
import com.example.aichinese.dto.ai.AiReportSnapshot;
import com.example.aichinese.dto.ai.CreateAiResponseReportRequest;
import com.example.aichinese.dto.ai.ReviewAiResponseReportRequest;
import com.example.aichinese.dto.ai.StudentAiResponseReportResponse;
import com.example.aichinese.entity.AiResponseReport;
import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiResponseReportReason;
import com.example.aichinese.entity.enums.AiResponseReportStatus;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.repository.AiChatMessageRepository;
import com.example.aichinese.repository.AiResponseReportRepository;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.security.PublicAuthRequestLimiter;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.util.AiInputSanitizer;
import com.example.aichinese.util.EnumLookups;
import com.example.aichinese.util.PaginationUtils;

import lombok.RequiredArgsConstructor;

/**
 * Reports of AI answers: a student reports an Ask SparkBot answer, a Xiaomei reply, a quiz, a story, a practice score,
 * a hint or a learning-plan note, and an admin resolves it (the answer was wrong and the admin acted) or dismisses it
 * (the answer was fine) with a note the student reads in My reports. Each report keeps its own copy of what was asked
 * and answered. A student reports a saved answer, score or plan once, and any other text once until it is decided on.
 */
@Service
@RequiredArgsConstructor
public class AiResponseReportService {

    public static final String TARGET_TYPE = "AI_RESPONSE_REPORT";
    /** The audit actions of an admin's decision on a report. */
    public static final String REVIEW_RESOLVED_ACTION = "AI_RESPONSE_REPORT_RESOLVED";
    public static final String REVIEW_DISMISSED_ACTION = "AI_RESPONSE_REPORT_DISMISSED";
    private static final String CHAT_MESSAGE_NOT_FOUND = "AI chat message was not found.";
    private static final int MAX_REPORT_DESCRIPTION_LENGTH = 1000;
    private static final int MAX_REVIEWER_NOTE_LENGTH = 1000;
    private static final int MAX_REPORT_SNAPSHOT_LENGTH = 4000;
    private static final Set<AiFeatureKey> REPORTABLE_FEATURES = EnumSet.of(
            AiFeatureKey.CHAT_TUTOR,
            AiFeatureKey.XIAOMEI_CONVERSATION,
            AiFeatureKey.QUIZ_GENERATOR,
            AiFeatureKey.STORY_GENERATOR,
            AiFeatureKey.PRACTICE_CHECK,
            // The plan texts SparkBot wrote: the snapshot is what the learner wrote and the AI text.
            AiFeatureKey.LEARNING_PLAN,
            // A hint card: what the hint was for (activity, item, page) and the hint as the learner read it.
            AiFeatureKey.HINT);
    /** My reports is the rail of Ask SparkBot; {@code /student/ai} itself opens Talk with Xiaomei, which has no rail. */
    private static final String STUDENT_REPORTS_PATH = "/student/ai/ask";
    /** The admin AI reports page selects the report its {@code report} query names, as the dashboard links it. */
    private static final String ADMIN_REPORT_PATH = "/admin/ai?report=";

    private final AiResponseReportRepository aiResponseReportRepository;
    private final AiChatMessageRepository aiChatMessageRepository;
    private final LearningPlanRepository learningPlanRepository;
    private final AiPracticeCheckService practiceCheckService;
    private final CurrentAccount currentAccount;
    private final OperationReceipts receipts;
    private final PublicAuthRequestLimiter requestLimiter;
    private final NotificationService notificationService;
    private final AuditLogService auditLogService;

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public StudentAiResponseReportResponse createReport(
            SecurityUserDetails currentUser,
            CreateAiResponseReportRequest request, UUID operationId) {
        User student = currentAccount.lock(currentUser);
        AiResponseReport report = receipts.runWithReference(operationId, student.getId(), List.of("ai.report", request),
                Long.class, () -> submitNewReport(student, request), AiResponseReport::getId,
                id -> aiResponseReportRepository.findById(id).orElseThrow(AiResponseReportService::missingReport));
        return toStudentResponse(report);
    }

    private AiResponseReport submitNewReport(User student, CreateAiResponseReportRequest request) {
        requestLimiter.checkAiReportAllowed(student.getId());
        AiFeatureKey feature = EnumLookups.tryFrom(AiFeatureKey.class, request.featureKey())
                .filter(REPORTABLE_FEATURES::contains)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Invalid AI feature key."));
        AiResponseReportReason reason = EnumLookups.tryFrom(AiResponseReportReason.class, request.reasonCategory())
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Invalid AI report reason category."));

        AiResponseReport report = new AiResponseReport();
        report.setStudentUser(student);
        report.setFeatureKey(feature);
        report.setReasonCategory(reason);
        report.setDescription(sanitizeAndRedact(request.description(), MAX_REPORT_DESCRIPTION_LENGTH));
        // For stored answers only the owner's server copy is reportable, even when the page sends snapshots.
        AiReportSnapshot turn = switch (feature) {
            case CHAT_TUTOR -> aiChatMessageRepository.findReportTurn(student.getId(), request.chatMessageId())
                    .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, CHAT_MESSAGE_NOT_FOUND));
            case PRACTICE_CHECK -> practiceCheckService.reportSnapshot(student.getId(), request.practiceCheckId());
            default -> new AiReportSnapshot(request.promptSnapshot(), request.aiResponseSnapshot());
        };
        report.setPromptSnapshot(snapshot(turn.prompt()));
        String answer = snapshot(turn.response());
        if (answer == null && feature != AiFeatureKey.CHAT_TUTOR) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "AI response snapshot is required when no server-side AI chat message can be resolved.");
        }
        report.setAiResponseSnapshot(answer == null ? "-" : answer);
        Long savedItem = savedItem(student.getId(), feature, request);
        report.setItemRef(savedItem != null ? savedItem.toString()
                : receipts.fingerprint(Arrays.asList(report.getPromptSnapshot(), report.getAiResponseSnapshot())));
        AiResponseReport earlier = aiResponseReportRepository
                .findFirstLockedByStudentUserIdAndFeatureKeyAndItemRefOrderByIdDesc(student.getId(), feature, report.getItemRef())
                .orElse(null);
        if (earlier != null && earlier.getStatus() == AiResponseReportStatus.PENDING_REVIEW) {
            // After a lost reply the learner may have changed the reason or the note, so the newer ones count.
            // Without a note, a second report leaves the first one's words alone.
            if ((report.getDescription() != null || earlier.getDescription() == null)
                    && (earlier.getReasonCategory() != reason
                    || !Objects.equals(earlier.getDescription(), report.getDescription()))) {
                earlier.setReasonCategory(reason);
                earlier.setDescription(report.getDescription());
                // One pending task, with the latest reason. An unchanged retry must not revive a read notice.
                notifyAdmins(earlier, student);
            }
            return earlier;
        }
        // The decision about a saved item stands. Another text can come up again after it, as an unchanged hint does.
        if (earlier != null && savedItem != null) {
            throw new ResponseStatusException(BAD_REQUEST, "You already reported this, and an admin has decided."
                    + " Read the admin's note in AI Helper › Ask SparkBot › My reports.");
        }
        AiResponseReport saved = aiResponseReportRepository.save(report);
        notifyAdmins(saved, student);
        auditLogService.safeRecord(student, "AI_RESPONSE_REPORT_CREATE", target(saved),
                "Student reported an AI answer for review.");
        return saved;
    }

    /** The learner's saved answer, check or plan. Null for a text only the page has, and for a plan draft that is gone. */
    private Long savedItem(Long studentId, AiFeatureKey feature, CreateAiResponseReportRequest request) {
        return switch (feature) {
            case CHAT_TUTOR -> request.chatMessageId();
            case PRACTICE_CHECK -> request.practiceCheckId();
            case LEARNING_PLAN -> Optional.ofNullable(request.learningPlanId())
                    .filter(id -> learningPlanRepository.existsByIdAndStudentUserId(id, studentId))
                    .orElse(null);
            default -> null;
        };
    }

    @Transactional(readOnly = true)
    public PageResponse<StudentAiResponseReportResponse> getCurrentUserReports(
            SecurityUserDetails currentUser, int page, int size) {
        return PageResponse.from(
                PaginationUtils.readPage(PaginationUtils.pageRequest(page, size),
                        request -> aiResponseReportRepository.findByStudentUserIdOrderByCreatedAtDescIdDesc(
                                currentUser.getUserId(), request)),
                AiResponseReportService::toStudentResponse);
    }

    @Transactional(readOnly = true)
    public StudentAiResponseReportResponse getCurrentUserReport(SecurityUserDetails currentUser, Long id) {
        return aiResponseReportRepository.findByIdAndStudentUserId(id, currentUser.getUserId())
                .map(AiResponseReportService::toStudentResponse)
                .orElseThrow(AiResponseReportService::missingReport);
    }

    /** The admin queue: every report, open ones first. */
    @Transactional(readOnly = true)
    public PageResponse<AdminAiResponseReportResponse> getAdminReports(int page, int size) {
        return PageResponse.from(
                PaginationUtils.readPage(PaginationUtils.pageRequest(page, size), aiResponseReportRepository::findAllOpenFirst),
                AiResponseReportService::toAdminResponse);
    }

    @Transactional(readOnly = true)
    public AdminAiResponseReportResponse getAdminReport(Long id) {
        return aiResponseReportRepository.findById(id)
                .map(AiResponseReportService::toAdminResponse)
                .orElseThrow(AiResponseReportService::missingReport);
    }

    /** Resolves or dismisses an open report with the note the student reads; the student is notified. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminAiResponseReportResponse reviewReport(
            SecurityUserDetails currentUser,
            Long id,
            ReviewAiResponseReportRequest request) {
        User reviewer = currentAccount.lock(currentUser);
        AiResponseReport report = aiResponseReportRepository.findLockedById(id)
                .orElseThrow(AiResponseReportService::missingReport);
        AiResponseReportStatus decision = EnumLookups.tryFrom(AiResponseReportStatus.class, request.status())
                .filter(status -> status != AiResponseReportStatus.PENDING_REVIEW)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Invalid AI report review status."));
        if (report.getStatus() != AiResponseReportStatus.PENDING_REVIEW) {
            throw new ResponseStatusException(BAD_REQUEST, "This AI report is already closed.");
        }
        if (!report.isUnchangedSince(request.expectedUpdatedAt())) {
            throw new ResponseStatusException(CONFLICT, "This AI report changed. Check the latest details before deciding.");
        }
        String reviewerNote = AiInputSanitizer.requireText(
                request.reviewerNote(), MAX_REVIEWER_NOTE_LENGTH, "Reviewer note is required.");

        report.setStatus(decision);
        report.setReviewerUser(reviewer);
        report.setReviewerNote(reviewerNote);
        report.setReviewedAt(LocalDateTime.now());
        aiResponseReportRepository.flush();

        // The log names the decision ("AI report resolved" / "dismissed").
        boolean resolved = decision == AiResponseReportStatus.RESOLVED;
        auditLogService.record(reviewer, resolved ? REVIEW_RESOLVED_ACTION : REVIEW_DISMISSED_ACTION, target(report), null,
                "Admin " + (resolved ? "resolved" : "dismissed") + " an AI report with a note to the student.");
        notificationService.withdrawAdminTask(TARGET_TYPE, report.getId(), ADMIN_REPORT_PATH + report.getId());
        notificationService.safeCreateNotification(report.getStudentUser(), reviewedDraft(report, resolved));
        return toAdminResponse(report);
    }

    /** Reports have no title: the number the admin page shows tells them apart. */
    private static AuditLogService.AuditTarget target(AiResponseReport report) {
        return new AuditLogService.AuditTarget(TARGET_TYPE, report.getId(), "#" + report.getId());
    }

    private static ResponseStatusException missingReport() {
        return new ResponseStatusException(NOT_FOUND, "AI response report was not found.");
    }

    public static Notification needsReviewDraft(AiResponseReport report, String studentName) {
        String reason = report.getReasonCategory().name().replace('_', ' ').toLowerCase(Locale.ROOT);
        return NotificationService.draft(
                NotificationType.ADMIN_TASK,
                "AI report needs review",
                studentName + " reported an AI answer (" + reason + ").",
                TARGET_TYPE,
                report.getId(),
                ADMIN_REPORT_PATH + report.getId());
    }

    public static Notification reviewedDraft(AiResponseReport report, boolean resolved) {
        return NotificationService.draft(
                NotificationType.AI_REPORT_REVIEW,
                "An admin replied to your AI report",
                resolved
                        ? "Your report was resolved. Read the admin's note in AI Helper › Ask SparkBot › My reports."
                        : "Your report was checked and dismissed. Read the admin's note in AI Helper › Ask SparkBot › My reports.",
                TARGET_TYPE,
                report.getId(),
                STUDENT_REPORTS_PATH + "?report=" + report.getId());
    }

    private void notifyAdmins(AiResponseReport report, User student) {
        String studentName = student.getDisplayName();
        Long reportId = report.getId();
        notificationService.notifyActiveAdmins(
                () -> needsReviewDraft(report, studentName),
                TARGET_TYPE + ":" + reportId,
                student.getId(),
                () -> aiResponseReportRepository.findWithReadLockById(reportId)
                        .filter(current -> current.getStatus() == AiResponseReportStatus.PENDING_REVIEW)
                        .filter(current -> current.getUpdatedAt().equals(report.getUpdatedAt()))
                        .isPresent());
    }

    private static String snapshot(String value) {
        return sanitizeAndRedact(value, MAX_REPORT_SNAPSHOT_LENGTH);
    }

    // Older reports may predate today's redaction rules. Keep the original evidence intact.
    private static String displayAnswer(AiResponseReport report) {
        String answer = snapshot(report.getAiResponseSnapshot());
        return answer == null ? "-" : answer;
    }

    private static AdminAiResponseReportResponse toAdminResponse(AiResponseReport report) {
        User student = report.getStudentUser();
        User reviewer = report.getReviewerUser();
        return new AdminAiResponseReportResponse(
                report.getId(),
                student.getDisplayName(),
                student.getEmail(),
                student.getDeletedAt() != null,
                report.getFeatureKey(),
                report.getReasonCategory(),
                sanitizeAndRedact(report.getDescription(), MAX_REPORT_DESCRIPTION_LENGTH),
                snapshot(report.getPromptSnapshot()),
                displayAnswer(report),
                report.getStatus(),
                reviewer != null ? reviewer.getDisplayName() : null,
                report.getReviewerNote(),
                report.getReviewedAt(),
                report.getCreatedAt(),
                report.getUpdatedAt());
    }

    private static StudentAiResponseReportResponse toStudentResponse(AiResponseReport report) {
        return new StudentAiResponseReportResponse(
                report.getId(),
                report.getFeatureKey(),
                report.getReasonCategory(),
                snapshot(report.getPromptSnapshot()),
                displayAnswer(report),
                report.getStatus(),
                report.getReviewerNote(),
                report.getReviewedAt(),
                report.getCreatedAt());
    }
}
