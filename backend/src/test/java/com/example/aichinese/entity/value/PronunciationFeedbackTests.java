package com.example.aichinese.entity.value;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;

import org.junit.jupiter.api.Test;

class PronunciationFeedbackTests {

    @Test
    void rejectsBlankTextIdenticalMismatchTonesAndOutOfRangeScores() {
        assertThatThrownBy(() -> new PronunciationFeedback.Issue(" ", PronunciationFeedback.IssueKind.OMITTED, null, null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new PronunciationFeedback.Issue("好", PronunciationFeedback.IssueKind.TONE_MISMATCH, 3, 3))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new PronunciationFeedback.ToneComparison(null, 1, 1))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new PronunciationFeedback(-1, 80, 90, List.of(), List.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new PronunciationFeedback(80, 101, 90, List.of(), List.of()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new PronunciationFeedback(80, 80, 150, List.of(), List.of()))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
