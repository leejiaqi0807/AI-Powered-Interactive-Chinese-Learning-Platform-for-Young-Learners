package com.example.aichinese.controller;

import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.util.UUID;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import jakarta.validation.Valid;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.learn.AnswerCheckResponse;
import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.dto.learn.MatchingCheckDto;
import com.example.aichinese.dto.learn.PracticeCompleteRequest;
import com.example.aichinese.dto.learn.PracticeCompleteResponse;
import com.example.aichinese.dto.learn.PracticeItemAnswerRequest;
import com.example.aichinese.dto.learn.PracticeSetResponse;
import com.example.aichinese.dto.learn.PracticeSetsResponse;
import com.example.aichinese.dto.learn.TypingCandidatesDto;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.learn.PracticeService;

import lombok.RequiredArgsConstructor;

/**
 * Practice sets by type ({@code flashcards}, {@code listening}, {@code tracing}, {@code drag-drop},
 * {@code matching}, {@code typing}): a set, instant checks, hint steps, typing candidates and finished runs.
 */
@RestController
@RequestMapping("/api/v1/students/practice/{type}/sets")
@RequiredArgsConstructor
public class StudentPracticeController {

    private final PracticeService practiceService;

    @GetMapping
    public ApiResponse<PracticeSetsResponse> sets(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String type) {
        return ApiResponse.success("Practice sets retrieved successfully.",
                practiceService.sets(currentUser, LearnParams.practiceType(type)));
    }

    @GetMapping("/{setId}")
    public ApiResponse<PracticeSetResponse> set(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String type,
            @PathVariable Long setId) {
        return ApiResponse.success("Practice set retrieved successfully.",
                practiceService.set(currentUser, LearnParams.practiceType(type), setId));
    }

    @PostMapping("/{setId}/check")
    public ApiResponse<AnswerCheckResponse> check(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String type,
            @PathVariable Long setId,
            @RequestParam(required = false) UUID operationId,
            @RequestParam(required = false) String expectedRevision,
            @Valid @RequestBody PracticeItemAnswerRequest answer) {
        return ApiResponse.success("Answer checked.",
                practiceService.check(currentUser, LearnParams.practiceType(type), setId, answer, operationId, expectedRevision));
    }

    @PostMapping("/{setId}/check-pairs")
    public ApiResponse<MatchingCheckDto.Response> checkPairs(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String type,
            @PathVariable Long setId,
            @RequestParam(required = false) UUID operationId,
            @RequestParam(required = false) String expectedRevision,
            @Valid @RequestBody MatchingCheckDto.Request request) {
        if (LearnParams.practiceType(type) != PracticeType.MATCHING) {
            throw new ResponseStatusException(NOT_FOUND, "Only matching sets have pairs to check.");
        }
        return ApiResponse.success("Pairs checked.",
                practiceService.checkPairs(currentUser, setId, request, operationId, expectedRevision));
    }

    @PostMapping("/{setId}/hint")
    public ApiResponse<HintDto.Step> hint(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String type,
            @PathVariable Long setId,
            @RequestParam(required = false) String expectedRevision, @Valid @RequestBody HintDto.Request request) {
        return ApiResponse.success("Hint retrieved.",
                practiceService.hint(currentUser, LearnParams.practiceType(type), setId, request, expectedRevision));
    }

    /** Typing only: the words the typed pinyin spells. */
    @PostMapping("/{setId}/candidates")
    public ApiResponse<TypingCandidatesDto.Response> candidates(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String type,
            @PathVariable Long setId,
            @RequestParam(required = false) String expectedRevision, @Valid @RequestBody TypingCandidatesDto.Request request) {
        if (LearnParams.practiceType(type) != PracticeType.TYPING) {
            throw new ResponseStatusException(NOT_FOUND, "Only typing sets offer words to choose from.");
        }
        return ApiResponse.success("Words retrieved.", practiceService.candidates(currentUser, setId, request, expectedRevision));
    }

    @PostMapping("/{setId}/complete")
    public ApiResponse<PracticeCompleteResponse> complete(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @PathVariable String type,
            @PathVariable Long setId,
            @RequestParam(required = false) UUID operationId,
            @RequestParam(required = false) String expectedRevision,
            @Valid @RequestBody PracticeCompleteRequest request) {
        return ApiResponse.success("Practice set finished.",
                practiceService.complete(currentUser, LearnParams.practiceType(type), setId, request, operationId, expectedRevision));
    }
}
