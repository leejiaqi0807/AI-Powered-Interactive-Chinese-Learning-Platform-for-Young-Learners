package com.example.aichinese.controller;

import java.time.Instant;
import java.util.UUID;

import org.springdoc.core.annotations.ParameterObject;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.support.CreateSupportRequest;
import com.example.aichinese.dto.support.LearnerSupport;
import com.example.aichinese.dto.support.SupportReplyRequest;
import com.example.aichinese.dto.support.SupportRequestCreatedResponse;
import com.example.aichinese.security.PublicAuthRequestLimiter;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.support.SupportService;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;

import lombok.RequiredArgsConstructor;

/** Account-bound support requests and replies, identified by the ticket number shown to the learner. */
@RestController
@RequestMapping("/api/v1/users/me/support")
@RequiredArgsConstructor
public class SupportController {

    private final SupportService supportService;
    private final PublicAuthRequestLimiter rateLimiter;

    @GetMapping
    public ApiResponse<PageResponse<LearnerSupport.Ticket>> list(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "10") int size) {
        return ApiResponse.success("Support requests retrieved.", supportService.mine(currentUser, page, size));
    }

    @GetMapping("/{number}")
    public ApiResponse<LearnerSupport.Conversation> conversation(
            @AuthenticationPrincipal SecurityUserDetails currentUser, @PathVariable int number) {
        return ApiResponse.success("Support request retrieved.", supportService.conversation(currentUser, number));
    }

    @StoredFileResponse
    @GetMapping("/{number}/attachments/{messageId}")
    public ResponseEntity<Resource> screenshot(@AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable int number, @PathVariable long messageId) {
        return FileDownloadResponseBuilder.buildAttachmentDownloadResponse(
                supportService.learnerScreenshot(currentUser, number, messageId));
    }

    @Operation(description = """
            Send the reply `body` and a unique `operationId` (UUID). Reuse that ID when retrying the same reply.
            The ID, `lastMessageId` and `expectedUpdatedAt` can go in the form or query string.
            The two optional version checks guard against new messages and changes to the ticket.
            """)
    @PostMapping(value = "/{number}/replies", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<LearnerSupport.Conversation> followUp(
            @AuthenticationPrincipal SecurityUserDetails currentUser, @PathVariable int number,
            @RequestParam UUID operationId, @RequestParam(required = false) Long lastMessageId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @ParameterObject @Valid @ModelAttribute SupportReplyRequest reply,
            @RequestParam(value = "screenshot", required = false) MultipartFile screenshot) {
        rateLimiter.checkLearnerSupportAllowed(currentUser.getUserId());
        return ApiResponse.success("Support request sent.", supportService.followUp(
                currentUser, number, reply.body(), screenshot, operationId, lastMessageId, expectedUpdatedAt));
    }

    @PostMapping("/{number}/solve")
    public ApiResponse<LearnerSupport.Conversation> solve(
            @AuthenticationPrincipal SecurityUserDetails currentUser, @PathVariable int number,
            @RequestParam long lastMessageId, @RequestParam UUID operationId, @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Marked as solved.",
                supportService.solveMine(currentUser, number, lastMessageId, operationId, expectedUpdatedAt));
    }

    @Operation(description = """
            Send `topic`, `subject` and `message`. A PNG or JPEG `screenshot` is optional.
            To avoid duplicate tickets on retry, include the same `operationId` (UUID) on both requests.
            """)
    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<SupportRequestCreatedResponse> create(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @ParameterObject @Valid @ModelAttribute CreateSupportRequest request,
            @RequestParam(value = "screenshot", required = false) MultipartFile screenshot) {
        rateLimiter.checkLearnerSupportAllowed(currentUser.getUserId());
        return ApiResponse.success("Support request sent.", supportService.create(currentUser, request, screenshot));
    }
}
