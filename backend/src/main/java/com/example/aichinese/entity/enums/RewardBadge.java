package com.example.aichinese.entity.enums;

import java.util.Locale;

/**
 * The badges students can earn, in the order the Progress page shows them. This is the single source of truth for
 * the badge catalogue: {@code DataSeeder} seeds exactly these rows and {@code XpService} awards them from real
 * events, so every seeded badge can be earned and every awarded badge exists. Each description states the rule.
 */
public enum RewardBadge {

    FIRST_STEPS("First Steps", "Finish your first lesson or practice set."),
    STREAK_EXPLORER("Streak Explorer", "Reach your daily goal 3 days in a row."),
    XP_STARTER("XP Starter", "Earn 50 XP."),
    QUIZ_STAR("Quiz Star", "Score 80% or more on a quiz."),
    LESSON_FINISHER("Lesson Finisher", "Finish 5 lessons or practice sets."),
    TEN_DAY_STREAK("10-day Streak", "Reach your daily goal 10 days in a row."),
    UNIT_CHAMPION("Unit Champion", "Finish every lesson of a Learn unit, review included."),
    XP_300("300 XP", "Earn 300 XP and reach Rank 4.");

    private final String badgeName;
    private final String description;

    RewardBadge(String badgeName, String description) {
        this.badgeName = badgeName;
        this.description = description;
    }

    public String badgeName() {
        return badgeName;
    }

    public String description() {
        return description;
    }

    /** The icon name stored with the badge, e.g. "first-steps". */
    public String iconKey() {
        return name().toLowerCase(Locale.ROOT).replace('_', '-');
    }
}
