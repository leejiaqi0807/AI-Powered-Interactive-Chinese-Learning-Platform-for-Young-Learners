package com.example.aichinese.controller;

import java.time.Instant;
import java.util.UUID;

import org.springdoc.core.annotations.ParameterObject;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.classes.AdminClassResponses.LessonEditor;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.QuizQuestionRequest;
import com.example.aichinese.dto.classes.QuizRequest;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.classes.LessonEditorService;

import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;

import lombok.RequiredArgsConstructor;

/**
 * The admin lesson editor of a class lesson. Every change answers with the whole editor, so the page always shows what
 * was saved (including the ids of the working copy the first change of a published lesson creates).
 */
@RestController
@RequestMapping("/api/v1/admin/lessons/{lessonId}")
@RequiredArgsConstructor
public class AdminLessonController {

    private final LessonEditorService editor;

    @Operation(description = """
            Supply the video upload's operationId after a lost response to confirm that this is still the recording
            saved by that operation. A missing or superseded upload returns 409.
            """)
    @GetMapping
    public ApiResponse<LessonEditor> lesson(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) UUID operationId) {
        return ApiResponse.success("Lesson retrieved successfully.", editor.editor(currentUser, lessonId, operationId));
    }

    @PutMapping("/content")
    public ApiResponse<LessonEditor> saveContent(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @Valid @RequestBody ClassRequests.LessonContent request) {
        return ApiResponse.success("Lesson saved.",
                editor.saveContent(currentUser, lessonId, expectedUpdatedAt, request));
    }

    @Operation(description = """
            Upload a `file` (MP4, WebM or MOV) and a `title`. Include the lesson's `expectedUpdatedAt` in the form
            or query string to prevent overwriting a newer edit. An optional, single-use operationId lets a
            subsequent GET confirm this upload without transferring the file again.
            """)
    @PostMapping(value = "/video", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<LessonEditor> saveVideo(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @RequestParam(required = false) UUID operationId,
            @ParameterObject @Valid @ModelAttribute ClassRequests.VideoUpload request,
            @RequestParam(value = "file", required = false) MultipartFile file) {
        return ApiResponse.success("Video saved.",
                editor.saveVideo(currentUser, operationId, lessonId, expectedUpdatedAt, request.title(), request.durationSeconds(), file));
    }

    @StoredFileResponse
    @GetMapping("/video/{videoId}/stream")
    public ResponseEntity<Resource> streamVideo(@PathVariable Long lessonId, @PathVariable Long videoId) {
        return FileDownloadResponseBuilder.buildInlineDownloadResponse(editor.streamVideo(lessonId, videoId));
    }

    @DeleteMapping("/video")
    public ApiResponse<LessonEditor> removeVideo(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Video removed.", editor.removeVideo(currentUser, lessonId, expectedUpdatedAt));
    }

    @PostMapping("/activities")
    public ApiResponse<LessonEditor> addActivity(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @RequestParam(required = false) UUID operationId,
            @Valid @RequestBody ClassRequests.Activity request) {
        return ApiResponse.success("Activity added.",
                editor.addActivity(currentUser, operationId, lessonId, expectedUpdatedAt, request));
    }

    @PutMapping("/activities/{type}/{activityId}")
    public ApiResponse<LessonEditor> updateActivity(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @PathVariable String type,
            @PathVariable Long activityId,
            @Valid @RequestBody ClassRequests.Activity request) {
        return ApiResponse.success("Activity saved.",
                editor.updateActivity(currentUser, lessonId, expectedUpdatedAt, type, activityId, request));
    }

    @PostMapping("/quizzes")
    public ApiResponse<LessonEditor> addQuiz(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @RequestParam(required = false) UUID operationId,
            @Valid @RequestBody QuizRequest request) {
        return ApiResponse.success("Quiz added.",
                editor.addQuiz(currentUser, operationId, lessonId, expectedUpdatedAt, request));
    }

    /** The quiz's settings: "Allow SparkBot hints" ({@code hintsAllowed}). */
    @PutMapping("/quizzes/{quizId}")
    public ApiResponse<LessonEditor> updateQuiz(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @PathVariable Long quizId,
            @Valid @RequestBody ClassRequests.QuizSettings request) {
        return ApiResponse.success("Quiz saved.", editor.updateQuiz(currentUser, lessonId, expectedUpdatedAt, quizId, request));
    }

    /** Adds a question (a lesson quiz has at most 5); {@code position} puts it at that place (the Undo of a deletion). */
    @PostMapping("/quizzes/{quizId}/questions")
    public ApiResponse<LessonEditor> addQuestion(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @PathVariable Long quizId,
            @RequestParam(required = false) UUID operationId,
            @Valid @RequestBody QuizQuestionRequest request) {
        return ApiResponse.success("Question added.",
                editor.addQuestion(currentUser, operationId, lessonId, expectedUpdatedAt, quizId, request));
    }

    @PutMapping("/questions/{questionId}")
    public ApiResponse<LessonEditor> updateQuestion(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @PathVariable Long questionId,
            @Valid @RequestBody QuizQuestionRequest request) {
        return ApiResponse.success("Question saved.",
                editor.updateQuestion(currentUser, lessonId, expectedUpdatedAt, questionId, request));
    }

    /** Keeps a question taken from the AI quiz draft as it is: it is no longer an unchecked AI draft. */
    @PostMapping("/questions/{questionId}/keep")
    public ApiResponse<LessonEditor> keepQuestion(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @PathVariable Long questionId) {
        return ApiResponse.success("Question kept.", editor.keepQuestion(currentUser, lessonId, expectedUpdatedAt, questionId));
    }

    @DeleteMapping("/questions/{questionId}")
    public ApiResponse<LessonEditor> deleteQuestion(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt,
            @PathVariable Long questionId) {
        return ApiResponse.success("Question removed.", editor.deleteQuestion(currentUser, lessonId, expectedUpdatedAt, questionId));
    }

    /** Publishes a draft lesson, or the unpublished changes of a published one. */
    @PostMapping("/publish")
    public ApiResponse<LessonEditor> publish(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Lesson published.", editor.publish(currentUser, lessonId, expectedUpdatedAt));
    }

    @DeleteMapping("/revision")
    public ApiResponse<LessonEditor> discardRevision(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Changes discarded.", editor.discardRevision(currentUser, lessonId, expectedUpdatedAt));
    }

    @PostMapping("/archive")
    public ApiResponse<LessonEditor> archive(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Lesson archived.", editor.archive(currentUser, lessonId, expectedUpdatedAt));
    }

    @PostMapping("/restore")
    public ApiResponse<LessonEditor> restore(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable Long lessonId,
            @RequestParam(required = false) Instant expectedUpdatedAt) {
        return ApiResponse.success("Lesson restored.", editor.restore(currentUser, lessonId, expectedUpdatedAt));
    }
}
