package com.example.aichinese.dto.learn;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import com.example.aichinese.entity.enums.RewardBadge;

/**
 * The student's Progress page: XP level, the streak with a month calendar of goal days and the eight badges in catalogue
 * order.
 */
public record ProgressOverviewResponse(
        int totalXp,
        int level,
        int xpIntoLevel,
        long nextLevelXp,
        int currentStreak,
        int bestStreak,
        Calendar calendar,
        List<BadgeView> badges) {

    /**
     * One month ({@code yyyy-MM}) of the streak calendar: the days the goal was reached. Days before {@code joinedOn}
     * are not missed days. {@code previousMonth}/{@code nextMonth} are null at the ends (the joining month, this month).
     */
    public record Calendar(
            String month,
            LocalDate today,
            LocalDate joinedOn,
            List<LocalDate> goalDays,
            Map<LocalDate, Map<XpSource, Integer>> xpByDay,
            String previousMonth,
            String nextMonth) {
    }

    /** Category totals keep the calendar bounded even on a day with many completed lessons. */
    public enum XpSource {
        LEARN, PRACTICE, LESSON_REVIEW, MISTAKES, DAILY_GOAL, OTHER
    }

    /** {@code key} is the {@link RewardBadge} enum value. */
    public record BadgeView(RewardBadge key, boolean earned, LocalDateTime earnedAt) {
    }
}
