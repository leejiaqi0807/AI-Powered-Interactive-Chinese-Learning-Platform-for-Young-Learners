package com.example.aichinese.service.learn;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.UUID;
import java.util.stream.LongStream;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.SecurityProperties;
import com.example.aichinese.dto.learn.LevelCheckNextRequest;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.service.learn.LevelCheckRunSigner.Grade;

class LevelCheckRunSignerTests {

    @Test
    void aFullTranscriptWithBigintIdsFitsTheRequestAndExpiresAfterOneDay() {
        var security = mock(SecurityProperties.class);
        when(security.secret()).thenReturn(UUID.randomUUID().toString());
        var clock = mock(LearnClock.class);
        Instant start = Instant.parse("2026-05-01T00:00:00Z");
        when(clock.now()).thenReturn(start);
        var signer = new LevelCheckRunSigner(security, clock);
        var answers = LongStream.range(0, LevelCheckNextRequest.MAX_ANSWERS)
                .mapToObj(i -> new LevelCheckNextRequest.Answer(Long.MAX_VALUE - i, Long.MAX_VALUE - i))
                .toList();
        var level = MandarinLevel.NEW_TO_MANDARIN;
        var grades = answers.stream().map(answer -> new Grade(answer, LevelCheckSkill.CHARACTERS,
                LevelCheckLevel.INTERMEDIATE, true)).toList();
        String token = signer.sign(Long.MAX_VALUE, level, UUID.randomUUID().toString(), grades, null, null);
        assertThat(signer.verify(Long.MAX_VALUE, level, token).grades()).isEqualTo(grades);
        assertThat(token.length()).isLessThanOrEqualTo(LevelCheckNextRequest.MAX_RUN_TOKEN_LENGTH);
        when(clock.now()).thenReturn(start.plus(LevelCheckRunSigner.RUN_TTL));
        assertThat(signer.verify(Long.MAX_VALUE, level, token).answered()).isEqualTo(answers);
        when(clock.now()).thenReturn(start.plus(LevelCheckRunSigner.RUN_TTL).plusSeconds(1));
        assertHttpError(() -> signer.verify(Long.MAX_VALUE, level, token), 400, "Start the level check again.");
    }
}
