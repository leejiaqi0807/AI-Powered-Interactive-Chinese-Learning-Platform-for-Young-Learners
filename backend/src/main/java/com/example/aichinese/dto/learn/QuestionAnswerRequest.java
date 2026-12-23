package com.example.aichinese.dto.learn;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.stripAnswer;

import com.fasterxml.jackson.annotation.JsonInclude;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

/**
 * One answer to a Learn question or a waiting mistake: the chosen option text, or the tiles in order separated by
 * spaces. A null answer means the question was skipped. A review can supply the wrong count from its snapshot. A skip
 * of a listening question may say that its audio did not play in the student's browser ({@code audioFailed}, "Audio
 * didn't load"): a lesson does not count that skip, like Practice ({@link PracticeItemAnswerRequest}).
 */
public record QuestionAnswerRequest(
        @NotNull(message = "Question is required.")
        @Positive(message = "Question is required.")
        Long questionId,

        @Size(max = PracticeItemDto.MAX_ATTEMPT_LENGTH, message = "Answer must not exceed {max} characters.")
        String answer,

        @JsonInclude(JsonInclude.Include.NON_NULL)
        @Positive Integer expectedWrongCount,

        // Left out of the receipt of every other answer, as before the field existed.
        @JsonInclude(JsonInclude.Include.NON_DEFAULT)
        boolean audioFailed) {

    public QuestionAnswerRequest(Long questionId, String answer) {
        this(questionId, answer, null);
    }

    public QuestionAnswerRequest(Long questionId, String answer, Integer expectedWrongCount) {
        this(questionId, answer, expectedWrongCount, false);
    }

    public QuestionAnswerRequest {
        answer = stripAnswer(answer);
    }

    @Override
    public String toString() {
        return "QuestionAnswerRequest[questionId=" + questionId + ", answer=" + redactLength(answer)
                + ", audioFailed=" + audioFailed + "]";
    }
}
