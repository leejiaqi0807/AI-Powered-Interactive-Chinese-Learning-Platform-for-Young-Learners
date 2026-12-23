package com.example.aichinese.dto.learn;

import java.util.List;

import com.example.aichinese.entity.enums.RewardBadge;

/** A saved daily goal, with the bonus XP, badges and rank earned when today's XP already meets it. */
public record DailyGoalChangeResponse(int dailyGoalXp, int bonusXp, List<RewardBadge> newBadges,
        XpResultResponse.RankUp rankUp) {
}
