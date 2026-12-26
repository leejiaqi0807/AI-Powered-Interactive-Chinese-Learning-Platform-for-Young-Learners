package com.example.aichinese.controller;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.Instant;
import java.util.UUID;

import org.springframework.core.io.Resource;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.support.SupportQueueResponse;
import com.example.aichinese.dto.support.SupportReplyRequest;
import com.example.aichinese.dto.support.SupportRequestDetailResponse;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.support.SupportService;
import com.example.aichinese.util.EnumLookups;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;

import lombok.RequiredArgsConstructor;

/** The admin Support queue: Open / Answered / Solved tabs, one request, reply, mark as solved and reopen. */
@RestController
@RequestMapping("/api/v1/admin/support")
@RequiredArgsConstructor
public class AdminSupportController {

    private final SupportService supportService;

    @GetMapping
    public ApiResponse<SupportQueueResponse> queue(
            @RequestParam(value = "status", defaultValue = "OPEN") String status,
            @Size(max = 200, message = "Keyword must not exceed 200 characters.")
            @RequestParam(value = "q", required = false) String search,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "20") int size) {
        SupportRequestStatus parsed = EnumLookups.tryFrom(SupportRequestStatus.class, status)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Invalid support status filter."));
        return ApiResponse.success("Support queue retrieved successfully.", supportService.queue(parsed, search, page, size));
    }

    @GetMapping("/{id}")
    public ApiResponse<SupportRequestDetailResponse> get(@PathVariable Long id) {
        return ApiResponse.success("Support request retrieved successfully.", supportService.get(id));
    }

    @PostMapping("/{id}/replies")
    public ApiResponse<SupportRequestDetailResponse> reply(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long id,
            @RequestParam(required = false) UUID operationId,
            @RequestParam(required = false) Long lastMessageId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @Valid @RequestBody SupportReplyRequest request) {
        return ApiResponse.success("Reply recorded.", supportService.reply(
                currentUser, id, request.body(), operationId, lastMessageId, expectedUpdatedAt));
    }

    /** Puts a reply whose e-mail was not confirmed in the learner's Support inbox. */
    @PostMapping("/{id}/replies/{messageId}/publish")
    public ApiResponse<SupportRequestDetailResponse> publishReply(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long id,
            @PathVariable Long messageId) {
        return ApiResponse.success("Reply published.", supportService.publishReply(currentUser, id, messageId));
    }

    @PostMapping("/{id}/solve")
    public ApiResponse<SupportRequestDetailResponse> solve(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long id, @RequestParam(required = false) Long lastMessageId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Marked as solved.", supportService.solve(currentUser, id, lastMessageId, expectedUpdatedAt));
    }

    /** Reopens a solved request (the Undo of "Mark as solved"): back to Answered after a reply, otherwise Open. */
    @PostMapping("/{id}/reopen")
    public ApiResponse<SupportRequestDetailResponse> reopen(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long id,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Request reopened.", supportService.reopen(currentUser, id, expectedUpdatedAt));
    }

    @StoredFileResponse
    @GetMapping("/attachments/{messageId}")
    public ResponseEntity<Resource> attachment(@PathVariable Long messageId) {
        return FileDownloadResponseBuilder.buildAttachmentDownloadResponse(supportService.attachment(messageId));
    }
}
