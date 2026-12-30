package com.example.aichinese.dto.learn;

import static com.example.aichinese.dto.DtoNormalization.diagnosticItemKey;
import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.strip;

import java.util.List;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Typing Practice IME lookup: the words the learner's typed pinyin spells. */
public final class TypingCandidatesDto {

    private TypingCandidatesDto() {
    }

    /** The words the typed pinyin spells, in the order a keyboard would offer them; empty when it spells none. */
    public record Response(List<String> words) {
    }

    public record Request(
            @NotBlank(message = "Item is required.")
            @Size(max = 40, message = "Item is required.")
            String itemKey,
            @NotBlank(message = "Type the pinyin first.")
            @Size(max = 200, message = "Pinyin must not exceed 200 characters.")
            String pinyin) {

        public Request {
            itemKey = strip(itemKey);
            pinyin = strip(pinyin);
        }

        @Override
        public String toString() {
            return "Request[itemKey=" + diagnosticItemKey(itemKey) + ", pinyin=" + redactLength(pinyin) + "]";
        }
    }
}
