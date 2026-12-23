package com.example.aichinese.dto.learn;

import java.util.List;

import com.example.aichinese.entity.enums.RewardBadge;

/** A saved daily goal, with the bonus XP and badges earned when today's XP already meets it. */
public record DailyGoalChangeResponse(int dailyGoalXp, int bonusXp, List<RewardBadge> newBadges) {
}
