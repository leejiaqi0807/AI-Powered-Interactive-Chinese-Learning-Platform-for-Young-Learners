package com.example.aichinese.dto.learn;

import static com.example.aichinese.dto.DtoNormalization.immutableListOrEmpty;
import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.util.TextUtils.trimToNull;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import com.example.aichinese.entity.enums.MandarinLevel;

/**
 * {@code POST /students/level-check/next}: the level the student picked (null = Beginner 1), every answer so far in
 * order, and the server-signed {@code runToken} returned by the previous step (omitted on the first call). An answer's
 * {@code optionId} is null for "I don't know yet"; {@code audioFailed} says that a listening question was passed over
 * because its audio did not play, which is no evidence either way.
 */
public record LevelCheckNextRequest(
        MandarinLevel startLevel,

        @Size(max = LevelCheckNextRequest.MAX_ANSWERS, message = LevelCheckNextRequest.TOO_MANY_ANSWERS)
        List<@NotNull(message = "Question is required.") @Valid Answer> answers,

        @Size(max = LevelCheckNextRequest.MAX_RUN_TOKEN_LENGTH, message = LevelCheckNextRequest.RESTART_MESSAGE)
        String runToken) {

    public static final int MAX_ANSWERS = 8;
    /** Base64url transcript with eight pairs of 19-digit ids, signed grades, learner id, question signature and HMAC. */
    public static final int MAX_RUN_TOKEN_LENGTH = 1024;
    public static final String TOO_MANY_ANSWERS = "The level check has at most " + MAX_ANSWERS + " questions.";
    public static final String RESTART_MESSAGE = "Start the level check again.";

    public LevelCheckNextRequest {
        answers = immutableListOrEmpty(answers);
        runToken = trimToNull(runToken);
    }

    @Override
    public String toString() {
        return "LevelCheckNextRequest[startLevel=" + startLevel
                + ", answers=" + answers.size()
                + ", runToken=" + redactValue(runToken) + "]";
    }

    public record Answer(
            @NotNull(message = "Question is required.")
            @Positive(message = "Question is required.")
            Long questionId,

            @Positive(message = "Answer option id must be positive.")
            Long optionId,

            // Left out of the receipt of every other answer, as before the field existed.
            @JsonInclude(JsonInclude.Include.NON_DEFAULT)
            boolean audioFailed) {

        public Answer(Long questionId, Long optionId) {
            this(questionId, optionId, false);
        }
    }
}
