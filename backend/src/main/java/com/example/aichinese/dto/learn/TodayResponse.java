package com.example.aichinese.dto.learn;

import java.time.LocalDate;
import java.util.List;

/**
 * Today at a glance: XP against the daily goal, the last seven days (oldest first, today last) and mistakes waiting.
 * The current goal uses today’s XP and the current setting. The week records goals already earned on each day.
 */
public record TodayResponse(
        int dailyGoalXp,
        int todayXp,
        boolean goalReached,
        List<Day> week,
        long mistakesWaiting,
        Review dailyReview) {

    /** A published lesson not yet credited for today's perfect review, or null when none is available. */
    public record Review(Long lessonId, String title, int xp, int dailyLimit) {
    }

    public record Day(LocalDate date, boolean goalReached) {
    }
}
