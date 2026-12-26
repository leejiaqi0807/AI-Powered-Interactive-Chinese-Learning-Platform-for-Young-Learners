package com.example.aichinese.service;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.math.BigInteger;
import java.util.List;

import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.classes.QuizSubmissionAnswerRequest;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.enums.LearnQuestionType;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.service.learn.LearnAnswers;
import com.example.aichinese.util.TextUtils;

/**
 * Server-side quiz scoring (FRLRN07). Option-based questions are scored by the chosen option
 * id against the single correct option (the answers of a question are all different).
 * Typed questions (FILL_BLANK, REARRANGE_SENTENCE) compare text as Learn and Practice do ({@link LearnAnswers}):
 * case, width, whitespace and punctuation are ignored, pinyin tones are not. A built sentence is also right in another
 * order that says the same, as it is there.
 */
public final class QuizScoring {

    public static final String OPTION_REQUIRED_MESSAGE =
            "Choose one of the listed options for every multiple-choice question.";
    public static final String ANSWER_REQUIRED_MESSAGE = "Answer is required.";

    private QuizScoring() {
    }

    public static QuizOption correctOption(List<QuizOption> options) {
        return options.stream().filter(QuizOption::isCorrectOption).findFirst().orElse(null);
    }

    /**
     * Validates one answer before it is saved. Returns the selected option, or null for a typed answer.
     *
     * @throws ResponseStatusException 400 when an option-based question has no valid option id or a
     *         short-answer question has no text
     */
    public static QuizOption validate(QuizQuestion question, List<QuizOption> options, QuizSubmissionAnswerRequest answer) {
        if (question.getQuestionType().isOptionBased()) {
            return options.stream().filter(option -> option.getId().equals(answer.optionId())).findFirst()
                    .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, OPTION_REQUIRED_MESSAGE));
        }
        if (TextUtils.normalizeAnswerText(answer.answerText()).isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, ANSWER_REQUIRED_MESSAGE);
        }
        return null;
    }

    /** Grades a selected ID using only this question's stored options, or checks the learner's typed answer. */
    public static boolean isCorrect(QuizQuestion question, List<QuizOption> options, Long selectedOptionId, String answerText) {
        if (question.getQuestionType().isOptionBased()) {
            QuizOption correct = correctOption(options);
            return correct != null && correct.getId().equals(selectedOptionId);
        }
        if (LearnAnswers.normalize(question.getCorrectAnswerText()).isEmpty()) {
            // The answer is a punctuation mark itself.
            String expected = TextUtils.normalizeAnswerText(question.getCorrectAnswerText());
            return !expected.isEmpty() && expected.equals(TextUtils.normalizeAnswerText(answerText));
        }
        LearnQuestionType type = question.getQuestionType() == QuizQuestionType.REARRANGE_SENTENCE
                ? LearnQuestionType.TRANSLATE_BUILD : null;
        return LearnAnswers.isCorrect(type, question.getCorrectAnswerText(), answerText);
    }

    /** Whole percentage rounded down, so 79.6 % never meets an "at least 80 %" rule (SDD 5.5). */
    public static int percentage(long score, long maxScore) {
        if (maxScore <= 0) {
            return 0;
        }
        // The stored score can occupy all 63 positive bits before scaling.
        return BigInteger.valueOf(score).multiply(BigInteger.valueOf(100))
                .divide(BigInteger.valueOf(maxScore)).intValueExact();
    }
}
