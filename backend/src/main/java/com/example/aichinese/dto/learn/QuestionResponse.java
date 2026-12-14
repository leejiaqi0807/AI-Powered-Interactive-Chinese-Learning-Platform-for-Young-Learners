package com.example.aichinese.dto.learn;

import java.util.List;

import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearnQuestionType;

/**
 * A question as the student sees it, without its answer: a Learn question, or a waiting mistake in the review.
 * Fields that would give the answer away are left out for the question type (no meaning on a meaning question, no
 * hanzi on a listening question). {@code type} is set when the interface writes the instruction, {@code prompt}
 * when the question carries its own wording (for example, a listening practice item saved for review).
 */
public record QuestionResponse(
        Long id,
        AnswerKind answerKind,
        LearnQuestionType type,
        String prompt,
        String hanzi,
        String pinyin,
        String meaning,
        String audioText,
        List<ChoiceOptionDto> options,
        List<String> tiles) {
}
