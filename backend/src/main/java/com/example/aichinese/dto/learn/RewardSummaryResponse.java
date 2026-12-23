package com.example.aichinese.dto.learn;

import java.time.LocalDate;

/** The server's platform day and time remaining let open pages refresh without guessing the learner's time zone. */
public record RewardSummaryResponse(int totalPoints, int currentStreak, int bestStreak, LocalDate platformDay, long nextDayInMillis) {
}
