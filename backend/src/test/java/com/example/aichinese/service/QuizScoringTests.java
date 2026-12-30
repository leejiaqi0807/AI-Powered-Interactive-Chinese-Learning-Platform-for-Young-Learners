package com.example.aichinese.service;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.classes.QuizSubmissionAnswerRequest;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.enums.QuizQuestionType;

/**
 * Proposal Table 6.2 "quiz scoring logic": option-based questions are scored by option id, only
 * short-answer types use (normalised) text matching, and invalid answers are rejected before any
 * attempt is stored.
 */
class QuizScoringTests {

    private static final long CORRECT_OPTION_ID = 11L;
    private static final long WRONG_OPTION_ID = 12L;
    private static final long FOREIGN_OPTION_ID = 99L;

    @Test
    void optionBasedQuestionIsScoredByOptionIdNotByText() {
        QuizQuestion question = question(QuizQuestionType.MULTIPLE_CHOICE, "nǐ hǎo");
        List<QuizOption> options = options();

        assertThat(QuizScoring.isCorrect(question, options, CORRECT_OPTION_ID, null)).isTrue();
        // Typing the correct text while choosing another option does not score: the option id decides.
        assertThat(QuizScoring.isCorrect(question, options, WRONG_OPTION_ID, "nǐ hǎo")).isFalse();
        assertThat(QuizScoring.isCorrect(question, options, null, "nǐ hǎo")).isFalse();
    }

    @Test
    void trueFalseAndToneQuestionsAreOptionBased() {
        assertThat(QuizQuestionType.TRUE_FALSE.isOptionBased()).isTrue();
        assertThat(QuizQuestionType.CHOOSE_TONE.isOptionBased()).isTrue();
        assertThat(QuizQuestionType.FILL_BLANK.isOptionBased()).isFalse();
        assertThat(QuizQuestionType.REARRANGE_SENTENCE.isOptionBased()).isFalse();
    }

    @Test
    void onlyTheCorrectOptionScoresWhileDifferentTonesStayDistinct() {
        QuizQuestion question = question(QuizQuestionType.CHOOSE_TONE, "mā");
        List<QuizOption> options = List.of(option(1, "mā", true), option(2, "ma", false), option(3, "mǎ", false));
        assertThat(QuizScoring.isCorrect(question, options, 1L, null)).isTrue();
        assertThat(QuizScoring.isCorrect(question, options, 2L, null)).isFalse();
        assertThat(QuizScoring.isCorrect(question, options, 3L, "mā")).isFalse();
        assertThat(QuizScoring.isCorrect(question, options, FOREIGN_OPTION_ID, "mā")).isFalse();
    }

    @Test
    void optionBasedQuestionRejectsMissingOrForeignOptionIds() {
        QuizQuestion question = question(QuizQuestionType.CHOOSE_PINYIN, "nǐ hǎo");

        assertHttpError(() -> QuizScoring.validate(question, options(), optionAnswer(null, "nǐ hǎo")),
                400, QuizScoring.OPTION_REQUIRED_MESSAGE);
        assertHttpError(() -> QuizScoring.validate(question, options(), optionAnswer(FOREIGN_OPTION_ID, null)),
                400, QuizScoring.OPTION_REQUIRED_MESSAGE);
    }

    @Test
    void shortAnswerTextIsTrimmedCaseWidthAndWhitespaceInsensitive() {
        QuizQuestion fillBlank = question(QuizQuestionType.FILL_BLANK, "Hao");
        QuizQuestion rearrange = question(QuizQuestionType.REARRANGE_SENTENCE, "我 是 学生");

        assertThat(QuizScoring.isCorrect(fillBlank, List.of(), null, "  hao  ")).isTrue();
        // Full-width letters (common with Chinese IMEs) are normalised by NFKC.
        assertThat(QuizScoring.isCorrect(fillBlank, List.of(), null, "ＨＡＯ")).isTrue();
        assertThat(QuizScoring.isCorrect(rearrange, List.of(), null, "我   是 学生")).isTrue();
        assertThat(QuizScoring.isCorrect(rearrange, List.of(), null, "我\u2028是\u0085学生")).isTrue();
        // SDD 5.4: spaces are ignored, so the sentence typed without spaces is also correct.
        assertThat(QuizScoring.isCorrect(rearrange, List.of(), null, "我是学生")).isTrue();
        assertThat(QuizScoring.isCorrect(question(QuizQuestionType.FILL_BLANK, "ni hao"), List.of(), null, "nihao")).isTrue();
        // An invisible edge character in the typed answer (pasted with it) is ignored.
        assertThat(QuizScoring.isCorrect(question(QuizQuestionType.FILL_BLANK, "好"), List.of(), null, "\ufeff好")).isTrue();
        assertThat(QuizScoring.isCorrect(fillBlank, List.of(), null, "hǎo"))
                .as("tone marks are significant")
                .isFalse();
    }

    /** As in Learn and Practice: "Type your answer" never asks for the full stop. Marks inside a number still count. */
    @Test
    void typedAnswersIgnorePunctuationUnlessItIsTheAnswer() {
        QuizQuestion sentence = question(QuizQuestionType.REARRANGE_SENTENCE, "我是学生");
        assertThat(QuizScoring.isCorrect(sentence, List.of(), null, "我是学生。")).isTrue();
        assertThat(QuizScoring.isCorrect(question(QuizQuestionType.FILL_BLANK, "你好！"), List.of(), null, "你好")).isTrue();
        assertThat(QuizScoring.isCorrect(question(QuizQuestionType.FILL_BLANK, "3.5"), List.of(), null, "35")).isFalse();
        QuizQuestion mark = question(QuizQuestionType.FILL_BLANK, "？");
        assertThat(QuizScoring.isCorrect(mark, List.of(), null, "?")).isTrue();
        assertThat(QuizScoring.isCorrect(mark, List.of(), null, "。")).isFalse();
    }

    @Test
    void aBuiltSentenceIsRightInAnyOrderThatSaysTheSameAsInLearn() {
        QuizQuestion sentence = question(QuizQuestionType.REARRANGE_SENTENCE, "我昨天很忙");
        assertThat(QuizScoring.isCorrect(sentence, List.of(), null, "昨天 我 很 忙")).isTrue();
        assertThat(QuizScoring.isCorrect(sentence, List.of(), null, "很忙我昨天")).isFalse();
        assertThat(QuizScoring.isCorrect(question(QuizQuestionType.FILL_BLANK, "我昨天很忙"), List.of(), null, "昨天我很忙"))
                .as("a gap has one answer").isFalse();
    }

    @Test
    void blankShortAnswerIsRejected() {
        QuizQuestion fillBlank = question(QuizQuestionType.FILL_BLANK, "hao");

        assertHttpError(() -> QuizScoring.validate(fillBlank, List.of(), new QuizSubmissionAnswerRequest(1L, null, "   ")),
                400, QuizScoring.ANSWER_REQUIRED_MESSAGE);
    }

    @Test
    void percentageHandlesZeroMaxScoreAndRoundsDown() {
        assertThat(QuizScoring.percentage(0, 0)).isZero();
        assertThat(QuizScoring.percentage(5, 10)).isEqualTo(50);
        assertThat(QuizScoring.percentage(2, 3)).isEqualTo(66);
        // 79.59 % must not count as "at least 80 %" (Quiz Star badge).
        assertThat(QuizScoring.percentage(39, 49)).isEqualTo(79);
        assertThat(QuizScoring.percentage(10, 10)).isEqualTo(100);
        assertThat(QuizScoring.percentage(Long.MAX_VALUE, Long.MAX_VALUE)).isEqualTo(100);
        assertThat(QuizScoring.percentage(Long.MAX_VALUE - 1, Long.MAX_VALUE)).isEqualTo(99);
        assertThat(QuizScoring.percentage(Long.MAX_VALUE / 2, Long.MAX_VALUE)).isEqualTo(49);
    }

    private static QuizQuestion question(QuizQuestionType type, String correctAnswerText) {
        QuizQuestion question = new QuizQuestion();
        question.setQuestionType(type);
        question.setCorrectAnswerText(correctAnswerText);
        return question;
    }

    private static List<QuizOption> options() {
        return List.of(option(CORRECT_OPTION_ID, "nǐ hǎo", true), option(WRONG_OPTION_ID, "zài jiàn", false));
    }

    private static QuizOption option(long id, String text, boolean correct) {
        QuizOption option = new QuizOption();
        option.setId(id);
        option.setOptionText(text);
        option.setCorrectOption(correct);
        return option;
    }

    private static QuizSubmissionAnswerRequest optionAnswer(Long optionId, String text) {
        return new QuizSubmissionAnswerRequest(1L, optionId, text);
    }
}
