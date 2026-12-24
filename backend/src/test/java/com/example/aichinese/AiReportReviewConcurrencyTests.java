package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.example.aichinese.dto.ai.CreateAiResponseReportRequest;
import com.example.aichinese.dto.ai.ReviewAiResponseReportRequest;
import com.example.aichinese.entity.AiResponseReport;
import com.example.aichinese.entity.enums.AiResponseReportStatus;
import com.example.aichinese.repository.AiResponseReportRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AiResponseReportService;
import com.example.aichinese.service.RefreshTokenService;
import com.example.aichinese.support.ApiIntegrationTest;

/** What a learner can do while an admin reviews their AI report. The review pauses right after its locked report lookup. */
class AiReportReviewConcurrencyTests extends ApiIntegrationTest {

    @Autowired
    private AiResponseReportService reports;

    @Autowired
    private AiResponseReportRepository reportRepository;

    /**
     * The review locks the report. If it locked the learner's account row too, it would hold up the learner's own account
     * writes, a token refresh among them, until it ends: the rotation must finish meanwhile.
     */
    @Test
    void aLearnersTokenRefreshDoesNotWaitForTheReviewOfTheirReport() throws Exception {
        String email = uniqueEmail("report-review");
        String learnerToken = api.registerStudent(email);
        long reportId = api.data(mockMvc.perform(api.jsonPost("/api/v1/ai/reports", learnerToken, Map.of(
                        "featureKey", "HINT", "reasonCategory", "UNCLEAR_EXPLANATION",
                        "promptSnapshot", "LISTENING #14 / 2 · /student/practice/listening",
                        "aiResponseSnapshot", "It starts with 一.")))
                .andExpect(status().isOk())
                .andReturn()).path("id").asLong();
        String refreshToken = refreshTokenService.issue(user(email), false).rawToken();
        SecurityUserDetails admin = principalFor(ADMIN_EMAIL);
        AtomicReference<RefreshTokenService.RefreshSession> rotated = new AtomicReference<>();

        withPausedOperation(
                pause -> withAfterMethod(reportRepository, "findLockedById", pause,
                        () -> reports.reviewReport(admin, reportId, new ReviewAiResponseReportRequest(
                                "RESOLVED", "Thanks, the hint no longer gives the answer away."))),
                () -> rotated.set(refreshTokenService.rotate(refreshToken)));

        assertThat(rotated.get().user().getEmail()).isEqualTo(email);
        assertThat(reportRepository.findById(reportId).orElseThrow().getStatus())
                .isEqualTo(AiResponseReportStatus.RESOLVED);
    }

    /** The second report waits for the decision. Its note, written into the report that is being decided, would reopen it. */
    @Test
    void aHintReportedAgainDuringTheReviewLeavesTheDecisionAsItIs() throws Exception {
        String email = uniqueEmail("report-again");
        api.registerStudent(email);
        SecurityUserDetails learner = principalFor(email);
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
