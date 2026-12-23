package com.example.aichinese.controller;

import java.time.Instant;
import java.util.UUID;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.classes.AdminClassResponses;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.classes.AdminClassList;
import com.example.aichinese.service.classes.ClassAuthoringService;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;

import lombok.RequiredArgsConstructor;

/**
 * Admin › Content › Classes: the classes and lessons list, the class page (details, units and lessons), publishing,
 * archiving, restoring and deleting a draft class. Every admin edits every class; there is no review step.
 */
@RestController
@RequestMapping("/api/v1/admin")
@RequiredArgsConstructor
public class AdminClassController {

    private final ClassAuthoringService classes;
    private final AdminClassList classList;

    @GetMapping("/classes")
    public ApiResponse<PageResponse<AdminClassResponses.ContentRow>> list(
            @Size(max = 200, message = "Keyword must not exceed 200 characters.")
            @RequestParam(value = "keyword", required = false) String keyword,
            @Size(max = 40, message = "Type filter must not exceed 40 characters.")
            @RequestParam(value = "type", required = false) String type,
            @Size(max = 40, message = "Status filter must not exceed 40 characters.")
            @RequestParam(value = "status", required = false) String status,
            @RequestParam(value = "page", defaultValue = "0") int page,
            @RequestParam(value = "size", defaultValue = "10") int size) {
        return ApiResponse.success("Classes retrieved successfully.", classList.list(keyword, type, status, page, size));
    }

    @PostMapping("/classes")
    public ApiResponse<AdminClassResponses.ClassPage> createClass(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @RequestParam(required = false) UUID operationId,
            @Valid @RequestBody ClassRequests.ClassDetails request) {
        return ApiResponse.success("Class created as a draft.", classes.createClass(currentUser, request, operationId));
    }

    @GetMapping("/classes/{classId}")
    public ApiResponse<AdminClassResponses.ClassPage> getClass(@PathVariable Long classId) {
        return ApiResponse.success("Class retrieved successfully.", classes.classPage(classId));
    }

    @PutMapping("/classes/{classId}")
    public ApiResponse<AdminClassResponses.ClassPage> saveDetails(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long classId,
            @RequestParam(required = false) String expectedRevision,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @Valid @RequestBody ClassRequests.ClassDetails request) {
        return ApiResponse.success("Class details saved.",
                classes.saveDetails(currentUser, classId, request, expectedRevision, expectedUpdatedAt));
    }

    @PostMapping("/classes/{classId}/publish")
    public ApiResponse<AdminClassResponses.ClassPage> publish(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long classId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Class published.", classes.publish(currentUser, classId, expectedUpdatedAt));
    }

    @PostMapping("/classes/{classId}/archive")
    public ApiResponse<AdminClassResponses.ClassPage> archive(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long classId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Class archived.", classes.archive(currentUser, classId, expectedUpdatedAt));
    }

    @PostMapping("/classes/{classId}/restore")
    public ApiResponse<AdminClassResponses.ClassPage> restore(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long classId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Class restored.", classes.restore(currentUser, classId, expectedUpdatedAt));
    }

    @DeleteMapping("/classes/{classId}")
    public ApiResponse<Void> deleteClass(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long classId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        classes.deleteClass(currentUser, classId, expectedUpdatedAt);
        return ApiResponse.success("Draft class deleted.", null);
    }

    /** A class has 2 units: a third is refused (409). */
    @PostMapping("/classes/{classId}/units")
    public ApiResponse<AdminClassResponses.ClassPage> addUnit(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long classId,
            @RequestParam(required = false) UUID operationId,
            @Valid @RequestBody ClassRequests.UnitTitle request) {
        return ApiResponse.success("Unit added.", classes.addUnit(currentUser, classId, request, operationId));
    }

    @PutMapping("/units/{unitId}")
    public ApiResponse<AdminClassResponses.ClassPage> renameUnit(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long unitId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @Valid @RequestBody ClassRequests.UnitTitle request) {
        return ApiResponse.success("Unit renamed.", classes.renameUnit(currentUser, unitId, expectedUpdatedAt, request));
    }

    /** Moves a lesson one place earlier in its unit; {@code expectedUpdatedAt} is the class's. */
    @PostMapping("/lessons/{lessonId}/move-earlier")
    public ApiResponse<AdminClassResponses.ClassPage> moveLessonEarlier(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Lesson moved.", classes.moveLessonEarlier(currentUser, lessonId, expectedUpdatedAt));
    }

    /** Copies a lesson into a new draft right after it and answers with the copy's editor. */
    @PostMapping("/lessons/{lessonId}/copy")
    public ApiResponse<AdminClassResponses.LessonEditor> copyLesson(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) UUID operationId) {
        return ApiResponse.success("Lesson copied as a draft.", classes.copyLesson(currentUser, lessonId, operationId));
    }

    /** Adds a draft lesson to the unit and answers with its editor. */
    @PostMapping("/units/{unitId}/lessons")
    public ApiResponse<AdminClassResponses.LessonEditor> addLesson(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long unitId,
            @RequestParam(required = false) UUID operationId,
            @Valid @RequestBody ClassRequests.LessonTitle request) {
        return ApiResponse.success("Lesson created as a draft.", classes.addLesson(currentUser, unitId, request, operationId));
    }
}
