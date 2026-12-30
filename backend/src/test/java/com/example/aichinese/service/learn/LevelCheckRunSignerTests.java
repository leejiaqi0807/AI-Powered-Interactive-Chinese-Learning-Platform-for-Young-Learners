package com.example.aichinese.service.learn;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.stream.LongStream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.learn.LevelCheckNextRequest;
import com.example.aichinese.dto.learn.LevelCheckNextRequest.Answer;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.service.learn.LevelCheckRunSigner.Grade;
import com.example.aichinese.service.learn.LevelCheckRunSigner.RunState;
import com.example.aichinese.support.ConfigFixtures;

class LevelCheckRunSignerTests {

    private static final Instant START = Instant.parse("2026-05-01T00:00:00Z");

    private final LearnClock clock = mock(LearnClock.class);
    private final LevelCheckRunSigner signer = new LevelCheckRunSigner(
            ConfigFixtures.securityProperties("unit-test-level-check-signing-key", 60_000L, false), clock);

    @BeforeEach
    void startTheClock() {
        when(clock.now()).thenReturn(START);
    }

    @Test
    void aFullTranscriptWithBigintIdsFitsTheRequestAndExpiresAfterOneDay() {
        var answers = LongStream.range(0, LevelCheckNextRequest.MAX_ANSWERS)
                .mapToObj(i -> new Answer(Long.MAX_VALUE - i, Long.MAX_VALUE - i, false))
                .toList();
        var level = MandarinLevel.NEW_TO_MANDARIN;
        var grades = answers.stream().map(answer -> new Grade(answer, LevelCheckSkill.CHARACTERS,
                LevelCheckLevel.INTERMEDIATE, true)).toList();
        String token = signer.sign(Long.MAX_VALUE, level, UUID.randomUUID().toString(), grades, null, null);
        assertThat(signer.verify(Long.MAX_VALUE, level, token).grades()).isEqualTo(grades);
        assertThat(token.length()).isLessThanOrEqualTo(LevelCheckNextRequest.MAX_RUN_TOKEN_LENGTH);
        when(clock.now()).thenReturn(START.plus(LevelCheckRunSigner.RUN_TTL));
        assertThat(signer.verify(Long.MAX_VALUE, level, token).answered()).isEqualTo(answers);
        when(clock.now()).thenReturn(START.plus(LevelCheckRunSigner.RUN_TTL).plusSeconds(1));
        assertRestart(Long.MAX_VALUE, level, token);
    }

    @Test
    void aRunIsReadBackOnlyUnchangedAndForItsOwnLearnerAndStartLevel() {
        var level = MandarinLevel.BEGINNER_1;
        // Right, "I don't know yet", and a recording that did not play.
        var grades = List.of(
                new Grade(new Answer(11L, 21L, false), LevelCheckSkill.VOCABULARY, LevelCheckLevel.BEGINNER_1, true),
                new Grade(new Answer(12L, null, false), LevelCheckSkill.CHARACTERS, LevelCheckLevel.BEGINNER_2, false),
                new Grade(new Answer(13L, null, true), LevelCheckSkill.LISTENING, LevelCheckLevel.ELEMENTARY, false));
        String token = signer.sign(7L, level, "run-1", grades, 14L, "question-signature");
        assertThat(signer.verify(7L, level, token)).isEqualTo(new RunState("run-1", grades, 14L, "question-signature"));

        assertRestart(8L, level, token);
        assertRestart(7L, MandarinLevel.BEGINNER_2, token);
        String[] parts = token.split("\\.");
        for (String forged : new String[] { null, "v2", "v2..", "v1." + parts[1] + "." + parts[2],
                "v2." + parts[1] + "A." + parts[2], "v2." + parts[1] + ".", token + ".more" }) {
            assertRestart(7L, level, forged);
        }
        // Signed by a server whose clock runs more than a minute ahead.
        when(clock.now()).thenReturn(START.minusSeconds(61));
        assertRestart(7L, level, token);
    }

    private void assertRestart(Long studentId, MandarinLevel startLevel, String token) {
        assertHttpError(() -> signer.verify(studentId, startLevel, token), 400, "Start the level check again.");
    }
}
