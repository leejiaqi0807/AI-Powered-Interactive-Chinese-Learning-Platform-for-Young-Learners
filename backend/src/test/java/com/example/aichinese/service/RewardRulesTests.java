package com.example.aichinese.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.RewardBadge;

/** XP levels, streak rules and the badge catalogue. */
class RewardRulesTests {

    private static final LocalDate TODAY = LocalDate.of(2026, 10, 18);

    @Test
    void levelIsOnePlusEveryHundredXp() {
        assertThat(RewardRules.levelFor(0)).isEqualTo(1);
        assertThat(RewardRules.levelFor(99)).isEqualTo(1);
        assertThat(RewardRules.levelFor(100)).isEqualTo(2);
        assertThat(RewardRules.levelFor(255)).isEqualTo(3);
        assertThat(RewardRules.levelFor(-20)).as("never below level 1").isEqualTo(1);
    }

    @Test
    void xpIntoLevelIsTheXpInsideTheLevel() {
        assertThat(RewardRules.xpIntoLevel(0)).isZero();
        assertThat(RewardRules.xpIntoLevel(55)).isEqualTo(55);
        assertThat(RewardRules.xpIntoLevel(230)).isEqualTo(30);
    }

    @Test
    void reachingTheGoalOnConsecutiveDaysExtendsTheStreak() {
        assertThat(RewardRules.nextStreak(null, 0, TODAY)).isEqualTo(1);
        assertThat(RewardRules.nextStreak(TODAY.minusDays(1), 1, TODAY)).isEqualTo(2);
        assertThat(RewardRules.nextStreak(TODAY.minusDays(1), 2, TODAY)).isEqualTo(RewardRules.STREAK_EXPLORER_DAYS);
    }

    @Test
    void sameDayKeepsAndAGapRestartsTheStreak() {
        assertThat(RewardRules.nextStreak(TODAY, 4, TODAY)).isEqualTo(4);
        assertThat(RewardRules.nextStreak(TODAY.minusDays(2), 5, TODAY)).isEqualTo(1);
        assertThat(RewardRules.nextStreak(TODAY.minusDays(30), 9, TODAY)).isEqualTo(1);
    }

    @Test
    void theCurrentStreakHoldsUntilADayIsMissed() {
        assertThat(RewardRules.currentStreak(TODAY, 4, TODAY)).isEqualTo(4);
        assertThat(RewardRules.currentStreak(TODAY.minusDays(1), 7, TODAY))
                .as("today can still keep yesterday's streak").isEqualTo(7);
        assertThat(RewardRules.currentStreak(TODAY.minusDays(2), 7, TODAY)).isZero();
        assertThat(RewardRules.currentStreak(null, 0, TODAY)).isZero();
    }

    @Test
    void dailyGoalIsTenTwentyOrThirty() {
        assertThat(RewardRules.isDailyGoalOption(10)).isTrue();
        assertThat(RewardRules.isDailyGoalOption(20)).isTrue();
        assertThat(RewardRules.isDailyGoalOption(30)).isTrue();
        assertThat(RewardRules.isDailyGoalOption(25)).isFalse();
        assertThat(RewardRules.isDailyGoalOption(null)).isFalse();
    }

    @Test
    void accuracyIsTheRoundedShareOfRightAnswers() {
        assertThat(RewardRules.accuracyPercent(9, 10)).isEqualTo(90);
        assertThat(RewardRules.accuracyPercent(2, 3)).isEqualTo(67);
        assertThat(RewardRules.accuracyPercent(1, 3)).isEqualTo(33);
        assertThat(RewardRules.accuracyPercent(0, 0)).isZero();
    }

    @Test
    void progressReservesZeroAndOneHundredForTheActualEndpoints() {
        assertThat(RewardRules.progressPercent(0, 0)).isZero();
        assertThat(RewardRules.progressPercent(0, 500)).isZero();
        assertThat(RewardRules.progressPercent(1, 500)).isOne();
        assertThat(RewardRules.progressPercent(2, 3)).isEqualTo(67);
        assertThat(RewardRules.progressPercent(499, 500)).isEqualTo(99);
        assertThat(RewardRules.progressPercent(500, 500)).isEqualTo(100);
        assertThat(RewardRules.accuracyPercent(499, 500)).isEqualTo(100);
    }

    @Test
    void aRankOpensEveryHundredXp() {
        assertThat(RewardRules.rankXp(1)).isZero();
        assertThat(RewardRules.rankXp(3)).isEqualTo(200);
        assertThat(RewardRules.levelFor(RewardRules.rankXp(4))).isEqualTo(4);
        int highestStoredLevel = RewardRules.levelFor(Integer.MAX_VALUE);
        assertThat(RewardRules.rankXp(highestStoredLevel + 1)).isEqualTo(2_147_483_700L);
    }

    /** UI rules: fixed XP for Flashcards, Tracing and Matching; XP per answer times the items for the others. */
    @Test
    void practiceSetXpFollowsTheUiRules() {
        assertThat(RewardRules.practiceSetXp(PracticeType.FLASHCARDS, 1, 6)).isEqualTo(10);
        assertThat(RewardRules.practiceSetXp(PracticeType.FLASHCARDS, 2, 6)).isEqualTo(15);
        assertThat(RewardRules.practiceSetXp(PracticeType.TRACING, 1, 1)).isEqualTo(10);
        assertThat(RewardRules.practiceSetXp(PracticeType.TRACING, 2, 1)).isEqualTo(15);
        assertThat(RewardRules.practiceSetXp(PracticeType.MATCHING, 1, 4)).isEqualTo(15);
        assertThat(RewardRules.practiceSetXp(PracticeType.LISTENING, 1, 5)).isEqualTo(15);
        assertThat(RewardRules.practiceSetXp(PracticeType.DRAG_DROP, 2, 4)).isEqualTo(16);
        assertThat(RewardRules.practiceSetXp(PracticeType.TYPING, 1, 8)).isEqualTo(16);
    }

    @Test
    void badgeCatalogueHasEightDistinctBadgesThatStateTheirRule() {
        RewardBadge[] badges = RewardBadge.values();
        assertThat(badges).hasSize(8).extracting(RewardBadge::badgeName).doesNotHaveDuplicates();
        assertThat(badges).extracting(RewardBadge::iconKey).doesNotHaveDuplicates();
        assertThat(RewardBadge.QUIZ_STAR.description()).contains(RewardRules.QUIZ_STAR_PERCENT + "%");
        assertThat(RewardBadge.STREAK_EXPLORER.description()).contains(String.valueOf(RewardRules.STREAK_EXPLORER_DAYS));
        assertThat(RewardBadge.TEN_DAY_STREAK.description()).contains(String.valueOf(RewardRules.TEN_DAY_STREAK_DAYS));
        assertThat(RewardBadge.XP_STARTER.description()).contains(String.valueOf(RewardRules.XP_STARTER_THRESHOLD));
        assertThat(RewardBadge.XP_300.description()).contains(String.valueOf(RewardRules.XP_300_THRESHOLD));
        assertThat(RewardBadge.LESSON_FINISHER.description()).contains(String.valueOf(RewardRules.LESSON_FINISHER_COUNT));
    }
}
