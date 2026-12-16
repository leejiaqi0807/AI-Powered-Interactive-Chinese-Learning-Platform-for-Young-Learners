package com.example.aichinese.service.learn;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.PlatformProperties;

class LearnClockTests {
    @Test
    void dayLengthTracksThePlatformZoneAcrossOffsetChanges() {
        LearnClock clock = new LearnClock(new PlatformProperties("America/New_York"));
        Instant spring = clock.startOfDayInstant(LocalDate.of(2026, 3, 8));
        Instant autumn = clock.startOfDayInstant(LocalDate.of(2026, 11, 1));

        assertThat(clock.millisUntilNextDay(spring)).isEqualTo(Duration.ofHours(23).toMillis());
        assertThat(clock.millisUntilNextDay(autumn)).isEqualTo(Duration.ofHours(25).toMillis());
    }

    @Test
    void roundsUpAtTheYearBoundaryAndThenStartsAFreshDay() {
        LearnClock clock = new LearnClock(new PlatformProperties("Asia/Singapore"));
        Instant midnight = Instant.parse("2026-12-31T16:00:00Z");
        assertThat(clock.millisUntilNextDay(midnight.minusNanos(1))).isOne();
        assertThat(clock.millisUntilNextDay(midnight.minusNanos(1_000_001))).isEqualTo(2);
        assertThat(clock.millisUntilNextDay(midnight)).isEqualTo(Duration.ofHours(24).toMillis());
    }
}
