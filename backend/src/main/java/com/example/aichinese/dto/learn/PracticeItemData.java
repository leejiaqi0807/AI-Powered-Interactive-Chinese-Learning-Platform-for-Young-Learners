package com.example.aichinese.dto.learn;

import static com.example.aichinese.dto.DtoNormalization.immutableListOrEmpty;
import static com.example.aichinese.util.TextUtils.trimToNull;

import java.util.List;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

/**
 * One item of a Practice set as admins edit it. Which fields an item uses depends on the set's type:
 * <ul>
 *   <li>Flashcards: hanzi, pinyin, meaning, optional example and its meaning;</li>
 *   <li>Listening: prompt, the Chinese read aloud ({@code audioText}), options, the right option, explanation;</li>
 *   <li>Tracing: the characters to write (hanzi), pinyin, meaning;</li>
 *   <li>Drag &amp; Drop: the sentence as tiles separated by spaces (hanzi), pinyin, meaning, extra tiles;</li>
 *   <li>Matching: hanzi, pinyin, meaning (the pair);</li>
 *   <li>Typing: the word (hanzi), pinyin, meaning, and look-alike words separated by spaces (distractors).</li>
 * </ul>
 */
public record PracticeItemData(
        @Size(max = 100, message = "Chinese text must not exceed 100 characters.")
        String hanzi,

        @Size(max = 200, message = "Pinyin must not exceed 200 characters.")
        String pinyin,

        @Size(max = 200, message = "Meaning must not exceed 200 characters.")
        String meaning,

        @Size(max = 300, message = "Question must not exceed 300 characters.")
        String prompt,

        @Size(max = 200, message = "The Chinese read aloud must not exceed 200 characters.")
        String audioText,

        @Size(max = 200, message = "Example must not exceed 200 characters.")
        String example,

        @Size(max = 300, message = "Example meaning must not exceed 300 characters.")
        String exampleMeaning,

        @Size(max = 6, message = "A question has at most 6 answers.")
        List<@NotNull(message = "Every answer needs text.") @Valid ChoiceOption> options,

        @PositiveOrZero(message = "Tick the right answer.")
        @Max(value = 5, message = "Tick the right answer.")
        Integer correctIndex,

        @Size(max = 500, message = "Explanation must not exceed 500 characters.")
        String explanation,

        @Size(max = 255, message = "Extra tiles must not exceed 255 characters.")
        String distractors) {

    public PracticeItemData {
        hanzi = trimToNull(hanzi);
        pinyin = trimToNull(pinyin);
        meaning = trimToNull(meaning);
        prompt = trimToNull(prompt);
        audioText = trimToNull(audioText);
        example = trimToNull(example);
        exampleMeaning = trimToNull(exampleMeaning);
        explanation = trimToNull(explanation);
        distractors = trimToNull(distractors);
        options = immutableListOrEmpty(options);
    }

    public static PracticeItemData word(String hanzi, String pinyin, String meaning) {
        return new PracticeItemData(hanzi, pinyin, meaning, null, null, null, null, List.of(), null, null, null);
    }

    public static PracticeItemData withDistractors(String hanzi, String pinyin, String meaning, String distractors) {
        return new PracticeItemData(hanzi, pinyin, meaning, null, null, null, null, List.of(), null, null, distractors);
    }

    public static PracticeItemData flashcard(
            String hanzi, String pinyin, String meaning, String example, String exampleMeaning) {
        return new PracticeItemData(hanzi, pinyin, meaning, null, null, example, exampleMeaning, List.of(), null, null, null);
    }

    public static PracticeItemData listening(
            String prompt, String audioText, List<ChoiceOption> options, Integer correctIndex, String explanation) {
        return new PracticeItemData(null, null, null, prompt, audioText, null, null, options, correctIndex, explanation, null);
    }
}
