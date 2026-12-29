package com.example.aichinese.controller;

import java.util.Map;

import org.springdoc.core.annotations.ParameterObject;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.ai.AdminAiProvidersDto;
import com.example.aichinese.dto.ai.AdminAiResponseReportResponse;
import com.example.aichinese.dto.ai.AdminAiSettingsResponse;
import com.example.aichinese.dto.ai.AdminAiSettingsUpdateRequest;
import com.example.aichinese.dto.ai.AdminAiUsageLogResponse;
import com.example.aichinese.dto.ai.AdminAiUsageSummaryResponse;
import com.example.aichinese.dto.ai.AiAvailabilityResponse;
import com.example.aichinese.dto.ai.AiQuizGeneratorResponse;
import com.example.aichinese.dto.ai.QuizDraftRequest;
import com.example.aichinese.dto.ai.ReviewAiResponseReportRequest;
import com.example.aichinese.dto.learn.HintPolicyDto;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.PlatformSettingsService;
import com.example.aichinese.service.ai.AiAvailabilityService;
import com.example.aichinese.service.ai.AiLogService;
import com.example.aichinese.service.ai.AiProviderSettingsService;
import com.example.aichinese.service.ai.AiResponseReportService;
import com.example.aichinese.service.ai.AiService;
import com.example.aichinese.service.learn.HintPolicyService;
import com.example.aichinese.service.learn.LearnClock;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;

import lombok.RequiredArgsConstructor;

/**
 * The admin AI area ({@code /api/v1/admin/ai/**}, ADMIN only): reports, usage, settings, AI providers, and the AI-assisted quiz
 * draft of the lesson editor.
 */
@RestController
@RequestMapping("/api/v1/admin/ai")
@RequiredArgsConstructor
public class AdminAiController {

    /** Shared query filters for AI usage log listing and CSV export. */
    public record UsageLogQueryParams(
            @Size(max = 80, message = "Feature type must not exceed 80 characters.")
            String featureType,
            @Size(max = 40, message = "Status must not exceed 40 characters.")
            String status,
            @Size(max = 40, message = "User role must not exceed 40 characters.")
            String userRole) {

        AiLogService.UsageFilter toFilter() {
            return AiLogService.UsageFilter.parse(featureType, status, userRole);
        }
    }

    private final AiResponseReportService aiResponseReportService;
    private final AiLogService aiLogService;
    private final PlatformSettingsService platformSettingsService;
    private final HintPolicyService hintPolicyService;
    private final AiService aiService;
    private final AiAvailabilityService availabilityService;
    private final AiProviderSettingsService providerSettingsService;
    private final LearnClock clock;

    /** Quiz authors see whether generation is available. Configuration diagnostics belong in the usage log. */
    @GetMapping("/quiz-draft/availability")
    public ApiResponse<AiAvailabilityResponse> quizDraftAvailability() {
        return ApiResponse.success("AI availability retrieved successfully.",
                new AiAvailabilityResponse(availabilityService.resolve(AiFeature.QUIZ_DRAFT).available()));
    }

    /**
     * Draft questions for a lesson's quiz, to check and edit before adding them: nothing is saved. A lesson quiz has
     * exactly 5 questions, so the draft writes at most the places left (refused when the quiz is full). Usage is logged
     * as QUIZ_DRAFT and limited like every AI request.
     */
    @PostMapping("/quiz-draft")
    public ApiResponse<AiQuizGeneratorResponse> quizDraft(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @Valid @RequestBody QuizDraftRequest request) {
        return ApiResponse.success(
                "AI-assisted draft generated. Review and edit it before saving; nothing has been saved.",
                aiService.quizDraft(currentUser, request));
    }

    /** The hint rules per level (AI Settings, "Hints for students"). */
    @GetMapping("/hints")
    public ApiResponse<HintPolicyDto.Response> hintPolicy() {
        return ApiResponse.success("Hint rules retrieved successfully.", hintPolicyService.policy());
    }

    @PutMapping("/hints")
    public ApiResponse<HintPolicyDto.Response> updateHintPolicy(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @Valid @RequestBody HintPolicyDto.UpdateRequest request,
            @RequestParam(required = false) String expectedRevision) {
        return ApiResponse.success("Hint rules saved.", hintPolicyService.update(currentUser, request, expectedRevision));
    }

    /** Every report, open ones first. */
    @GetMapping("/reports")
    public ApiResponse<PageResponse<AdminAiResponseReportResponse>> listReports(
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return ApiResponse.success(
                "AI response report queue retrieved successfully.",
                aiResponseReportService.getAdminReports(page, size));
    }

    /** Opens a report linked from a notification or the dashboard, regardless of its place in the queue. */
    @GetMapping("/reports/{id}")
    public ApiResponse<AdminAiResponseReportResponse> report(@PathVariable Long id) {
        return ApiResponse.success("AI response report retrieved successfully.", aiResponseReportService.getAdminReport(id));
    }

    /** Resolves (RESOLVED) or dismisses (DISMISSED) an open report with a note to the student. */
    @PostMapping("/reports/{id}/review")
    public ApiResponse<AdminAiResponseReportResponse> reviewReport(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long id,
            @Valid @RequestBody ReviewAiResponseReportRequest request) {
        return ApiResponse.success(
                "AI response report reviewed successfully.",
                aiResponseReportService.reviewReport(currentUser, id, request));
    }

    @GetMapping("/usage/summary")
    public ApiResponse<AdminAiUsageSummaryResponse> usageSummary() {
        return ApiResponse.success("AI usage summary retrieved successfully.", aiLogService.getUsageSummary());
    }

    @GetMapping("/usage-logs")
    public ApiResponse<PageResponse<AdminAiUsageLogResponse>> listUsageLogs(
            @ParameterObject @Valid @ModelAttribute UsageLogQueryParams query,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return ApiResponse.success(
                "AI usage logs retrieved successfully.",
                aiLogService.getUsageLogs(query.toFilter(), page, size));
    }

    /** The filtered log as a CSV file (newest first, at most AiLogService.MAX_EXPORT_ROWS rows); audited. */
    @CsvAttachmentResponse
    @GetMapping(value = "/usage-logs/export", produces = "text/csv")
    public ResponseEntity<byte[]> exportUsageLogs(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @ParameterObject @Valid @ModelAttribute UsageLogQueryParams query) {
        String csv = aiLogService.exportUsageLogsCsv(currentUser, query.toFilter());
        return FileDownloadResponseBuilder.csvAttachment("ai-usage-log-" + clock.today() + ".csv", csv);
    }

    /** Which provider, key and model each AI feature uses (the AI providers page). Secrets are never returned. */
    @GetMapping("/providers")
    public ApiResponse<AdminAiProvidersDto.Response> providers() {
        return ApiResponse.success("AI providers retrieved successfully.", providerSettingsService.overview());
    }

    /**
     * Saves one feature's provider settings; {@code expectedRevision} is the feature's revision as loaded (0 when never
     * saved). A stale revision is 409; saving the values already saved changes nothing.
     */
    @PutMapping("/providers/{feature}")
    public ApiResponse<AdminAiProvidersDto.Response> updateProvider(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String feature,
            @RequestBody AdminAiProvidersDto.UpdateRequest request,
            @RequestParam(required = false) Long expectedRevision) {
        return ApiResponse.success("AI provider settings saved.", providerSettingsService.update(
                currentUser, AiProviderSettingsService.feature(feature), request, expectedRevision));
    }

    /**
     * "Use these settings for all text features": copies one feature's saved Custom settings to the text features
     * (features switched Off stay off). {@code expectedRevision} is the source feature's revision the admin confirmed;
     * the body must include the revisions of the features being changed. A missing or stale revision returns 409.
     */
    @PostMapping("/providers/apply-to-all")
    public ApiResponse<AdminAiProvidersDto.Response> applyProviderToAll(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @RequestParam String from,
            @RequestParam(required = false) Long expectedRevision,
            @RequestBody Map<AiFeature, Long> targetRevisions) {
        var result = providerSettingsService.applyToAll(currentUser, AiProviderSettingsService.feature(from),
                expectedRevision, targetRevisions);
        return ApiResponse.success(Integer.valueOf(0).equals(result.copiedFeatureCount())
                ? "No AI provider settings needed to be copied."
                : "AI provider settings copied to the text features.", result);
    }

    /** "Test connection": a tiny prompt with the feature's saved settings, outside the learner quota and usage log. */
    @PostMapping("/providers/{feature}/test")
    public ApiResponse<AdminAiProvidersDto.TestResponse> testProvider(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String feature) {
        return ApiResponse.success("AI provider connection tested.",
                providerSettingsService.test(currentUser, AiProviderSettingsService.feature(feature)));
    }

    @GetMapping("/settings")
    public ApiResponse<AdminAiSettingsResponse> settings() {
        return ApiResponse.success("AI settings retrieved successfully.", platformSettingsService.getAiSettings());
    }

    @PutMapping("/settings")
    public ApiResponse<AdminAiSettingsResponse> updateSettings(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @Valid @RequestBody AdminAiSettingsUpdateRequest request,
            @RequestParam(required = false) String expectedRevision) {
        return ApiResponse.success("AI settings updated successfully.",
                platformSettingsService.updateAiSettings(currentUser, request, expectedRevision));
    }
}
