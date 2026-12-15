package com.example.aichinese.dto.learn;

import static com.example.aichinese.dto.DtoNormalization.immutableListOrEmpty;

import java.util.List;
import java.util.Map;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import io.swagger.v3.oas.annotations.media.Schema;

/** A complete Matching board, graded together before the learner requests the result and XP. */
public final class MatchingCheckDto {

    private MatchingCheckDto() {
    }

    @Schema(name = "MatchingCheckRequest")
    public record Request(
            @Size(min = 2, max = PracticeSetRequest.MAX_ITEMS, message = "Pair each word with one meaning.")
            List<@NotNull(message = "Item is required.") @Valid PracticeItemAnswerRequest> answers) {

        public Request {
            answers = immutableListOrEmpty(answers);
        }
    }

    @Schema(name = "MatchingCheckResponse")
    public record Response(Map<String, Boolean> correctByItem) {
    }
}
