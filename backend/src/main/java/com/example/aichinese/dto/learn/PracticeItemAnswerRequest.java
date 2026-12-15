package com.example.aichinese.dto.learn;

import static com.example.aichinese.dto.DtoNormalization.diagnosticItemKey;
import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.strip;
import static com.example.aichinese.dto.DtoNormalization.stripAnswer;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import com.example.aichinese.entity.enums.AnswerConfidence;

/**
 * One answer to a Practice item (chosen option text, matched meaning, or tiles separated by spaces). A check may say
 * how sure the student was; an answer after a hint counts as a guess. Whether a hint came first is what the server
 * gave for the item ({@code served_hints}), never what a request says. A Listening skip may say that the item's audio
 * did not play in the student's browser ({@code audioFailed}, "Audio didn't load"): that skip is not counted.
 */
public record PracticeItemAnswerRequest(
        @NotBlank(message = "Item is required.")
        @Size(max = 40, message = "Item is required.")
        String itemKey,

        @Size(max = PracticeItemDto.MAX_ATTEMPT_LENGTH, message = "Answer must not exceed {max} characters.")
        String answer,

        AnswerConfidence confidence,

        boolean audioFailed) {

    public PracticeItemAnswerRequest {
        itemKey = strip(itemKey);
        answer = stripAnswer(answer);
    }

    @Override
    public String toString() {
        return "PracticeItemAnswerRequest[itemKey=" + diagnosticItemKey(itemKey)
                + ", answer=" + redactLength(answer)
                + ", confidence=" + confidence
                + ", audioFailed=" + audioFailed + "]";
    }
}
