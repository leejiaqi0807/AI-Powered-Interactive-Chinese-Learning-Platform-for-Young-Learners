package com.example.aichinese.controller;

import java.time.Instant;
import java.util.UUID;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.learn.AdminLearningPathResponse;
import com.example.aichinese.dto.learn.LevelCheckQuestionDto;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.learn.LearningPathAdminService;

import lombok.RequiredArgsConstructor;

/** The platform's own Learn path (units) and the level check question bank, for admins. */
@RestController
@RequestMapping("/api/v1/admin/learning-path")
@RequiredArgsConstructor
public class AdminLearningPathController {

    private final LearningPathAdminService learningPathAdminService;

    @GetMapping
    public ApiResponse<AdminLearningPathResponse> overview() {
        return ApiResponse.success("Learning path retrieved successfully.", learningPathAdminService.overview());
    }

    @GetMapping("/units/{unitId}")
    public ApiResponse<AdminLearningPathResponse.UnitDetail> unit(@PathVariable Long unitId) {
        return ApiResponse.success("Unit retrieved successfully.", learningPathAdminService.unit(unitId));
    }

    @PostMapping("/units/{unitId}/publish")
    public ApiResponse<AdminLearningPathResponse.UnitDetail> publishUnit(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long unitId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Unit published.",
                learningPathAdminService.setUnitStatus(currentUser, unitId, PublishStatus.PUBLISHED, expectedUpdatedAt));
    }

    @PostMapping("/units/{unitId}/unpublish")
    public ApiResponse<AdminLearningPathResponse.UnitDetail> unpublishUnit(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long unitId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Unit unpublished.",
                learningPathAdminService.setUnitStatus(currentUser, unitId, PublishStatus.DRAFT, expectedUpdatedAt));
    }

    @GetMapping("/level-check-questions")
    public ApiResponse<PageResponse<LevelCheckQuestionDto.Row>> questions(
            @Size(max = 200, message = "Keyword must not exceed 200 characters.")
            @RequestParam(value = "q", required = false) String q,
            @Size(max = 40, message = "Status must not exceed 40 characters.")
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        return ApiResponse.success("Level check questions retrieved successfully.",
                learningPathAdminService.questions(q, LearnParams.optionalPublishStatus(status), page, size));
    }

    @GetMapping("/level-check-questions/{questionId}")
    public ApiResponse<LevelCheckQuestionDto.Detail> question(@PathVariable Long questionId) {
        return ApiResponse.success("Level check question retrieved successfully.",
                learningPathAdminService.question(questionId));
    }

    @PostMapping("/level-check-questions")
    public ApiResponse<LevelCheckQuestionDto.Detail> createQuestion(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @RequestParam(required = false) UUID operationId,
            @Valid @RequestBody LevelCheckQuestionDto.Request request) {
        return ApiResponse.success("Question saved.", learningPathAdminService.createQuestion(currentUser, request, operationId));
    }

    @PutMapping("/level-check-questions/{questionId}")
    public ApiResponse<LevelCheckQuestionDto.Detail> updateQuestion(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long questionId,
            @RequestParam(required = false) String expectedRevision,
            @Valid @RequestBody LevelCheckQuestionDto.Request request) {
        return ApiResponse.success("Question saved.",
                learningPathAdminService.updateQuestion(currentUser, questionId, request, expectedRevision));
    }

    /** Publishes the question as it is saved, without sending (and so overwriting) its content. */
    @PostMapping("/level-check-questions/{questionId}/publish")
    public ApiResponse<LevelCheckQuestionDto.Detail> publishQuestion(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long questionId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Question published.",
                learningPathAdminService.publishQuestion(currentUser, questionId, expectedUpdatedAt));
    }

    /** Back to a draft, as it is saved: the Undo of Publish. */
    @PostMapping("/level-check-questions/{questionId}/unpublish")
    public ApiResponse<LevelCheckQuestionDto.Detail> unpublishQuestion(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long questionId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Question unpublished.",
                learningPathAdminService.unpublishQuestion(currentUser, questionId, expectedUpdatedAt));
    }
}
