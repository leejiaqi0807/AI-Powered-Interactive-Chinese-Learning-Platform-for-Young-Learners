package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.example.aichinese.dto.ai.CreateAiResponseReportRequest;
import com.example.aichinese.dto.ai.ReviewAiResponseReportRequest;
import com.example.aichinese.entity.AiResponseReport;
import com.example.aichinese.entity.enums.AiResponseReportStatus;
import com.example.aichinese.repository.AiResponseReportRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.AccountDeletionService;
import com.example.aichinese.service.account.RefreshTokenService;
import com.example.aichinese.service.ai.AiResponseReportService;
import com.example.aichinese.support.ApiIntegrationTest;

/** Interleavings of a learner's report, admin notification and review. */
class AiReportReviewConcurrencyTests extends ApiIntegrationTest {

    @Autowired
    private AiResponseReportService reports;

    @Autowired
    private AiResponseReportRepository reportRepository;

    @Autowired
    private AccountDeletionService deletion;

    @Test
    void delayedAdminNoticeCannotRestoreATaskAfterReview() throws Exception {
        var learner = registerLearner("report-notice").principal();
        var admin = principalFor(ADMIN_EMAIL);
        withPausedOperation(pause -> withAfterMethod(userRepository, "findActiveIdsByRoleName", pause,
                () -> reports.createReport(learner, hintReport("Incorrect hint."), null)), () -> {
            Long id = reportRepository.findIdsByStudentUserId(learner.getUserId()).getFirst();
            reports.reviewReport(admin, id, new ReviewAiResponseReportRequest("RESOLVED", "Corrected."));
        });

        var report = reports.getCurrentUserReports(learner, 0, 1).items().getFirst();
        assertThat(report.status()).isEqualTo(AiResponseReportStatus.RESOLVED);
        assertThat(notificationsOf(ADMIN_EMAIL)).noneMatch(notice ->
                AiResponseReportService.TARGET_TYPE.equals(notice.getTargetType()) && report.id().equals(notice.getTargetId()));
    }

    /**
     * The review locks the report. If it locked the learner's account row too, it would hold up the learner's own account
     * writes, a token refresh among them, until it ends: the rotation must finish meanwhile.
     */
    @Test
    void aLearnersTokenRefreshDoesNotWaitForTheReviewOfTheirReport() throws Exception {
        SecurityUserDetails learner = registerLearner("report-review").principal();
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        Long reportId = reports.createReport(learner, hintReport("The hint gives the answer away."), null).id();
        String refreshToken = refreshTokenService.issue(user(learner.getUsername()), false).rawToken();
        AtomicReference<RefreshTokenService.RefreshSession> rotated = new AtomicReference<>();

        withPausedOperation(
                pause -> withAfterMethod(reportRepository, "findLockedById", pause,
                        () -> reports.reviewReport(admin, reportId, new ReviewAiResponseReportRequest(
                                "RESOLVED", "Thanks, the hint no longer gives the answer away."))),
                () -> rotated.set(refreshTokenService.rotate(refreshToken)));

        assertThat(rotated.get().user().getEmail()).isEqualTo(learner.getUsername());
        assertThat(reportRepository.findById(reportId).orElseThrow().getStatus())
                .isEqualTo(AiResponseReportStatus.RESOLVED);
    }

    @Test
    void deletionWaitsForTheReportBeforeRemovingItsNotices() throws Exception {
        var learner = registerLearner("report-deletion").principal();
        var admin = principalFor(ADMIN_EMAIL);
        Long id = reports.createReport(learner, hintReport("Incorrect hint."), null).id();
        assertThat(notificationRepository.findIdsByTarget(AiResponseReportService.TARGET_TYPE, List.of(id))).isNotEmpty();

        withRowLock(jdbc, "ai_response_reports",
                pause -> withAfterMethod(reportRepository, "findLockedById", pause,
                        () -> reports.reviewReport(admin, id, new ReviewAiResponseReportRequest("RESOLVED", "Corrected."))),
                () -> {
                    deletion.delete(learner, learner.getUsername());
                    return null;
                });

        AiResponseReport report = reportRepository.findById(id).orElseThrow();
        assertThat(report.getStatus()).isEqualTo(AiResponseReportStatus.RESOLVED);
        assertThat(report.getDescription()).isNull();
        assertThat(report.getStudentUser().getDeletedAt()).isNotNull();
        assertThat(notificationRepository.findIdsByTarget(AiResponseReportService.TARGET_TYPE, List.of(id))).isEmpty();
    }

    /** The second report waits for the decision. Its note, written into the report that is being decided, would reopen it. */
    @Test
    void aHintReportedAgainDuringTheReviewLeavesTheDecisionAsItIs() throws Exception {
        SecurityUserDetails learner = registerLearner("report-again").principal();
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        Long reportId = reports.createReport(learner, hintReport("It starts with 二."), null).id();

        Long second = withRowLock(jdbc, "ai_response_reports",
                pause -> withAfterMethod(reportRepository, "findLockedById", pause,
                        () -> reports.reviewReport(admin, reportId, new ReviewAiResponseReportRequest("RESOLVED", "Corrected."))),
                () -> reports.createReport(learner, hintReport("It is still wrong."), null).id());

        assertThat(second).isNotEqualTo(reportId);
        assertThat(reportRepository.findById(reportId).orElseThrow())
                .extracting(AiResponseReport::getStatus, AiResponseReport::getReviewerNote, AiResponseReport::getDescription)
                .containsExactly(AiResponseReportStatus.RESOLVED, "Corrected.", "It starts with 二.");
    }

    private static CreateAiResponseReportRequest hintReport(String note) {
        return new CreateAiResponseReportRequest(null, null, null, "HINT", "INCORRECT_CONTENT", note,
                "LISTENING #14 / 2 · /student/practice/listening", "It starts with 一.");
    }
}
