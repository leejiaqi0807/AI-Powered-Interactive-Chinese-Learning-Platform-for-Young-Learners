package com.example.aichinese.dto.learn;

import com.example.aichinese.entity.enums.LearnLessonKind;

/**
 * The result of a played stop. A checkpoint below its pass mark is not passed: nothing is recorded or unlocked.
 * {@code nextLesson} is the stop to do next (newly unlocked or still open), null at the end of the path.
 * {@code dailyReview} says what became of today's review XP when a lesson of an earlier day was played again.
 */
public record LessonCompleteResponse(
        LearnLessonKind kind,
        boolean passed,
        Integer passPercent,
        int accuracy,
        NextStop nextLesson,
        DailyReview dailyReview,
        XpResultResponse xp) {

    public record NextStop(String title, boolean unlockedNow, long id) {
    }

    /**
     * EARNED: this run was perfect and paid {@code xp}. OPEN: a perfect run of this lesson still pays it today.
     * LIMIT_REACHED: {@code dailyLimit} other lessons were paid today. A lesson paid today before has no review left.
     */
    public record DailyReview(Outcome outcome, int xp, int dailyLimit) {

        public enum Outcome {
            EARNED,
            OPEN,
            LIMIT_REACHED
        }
    }
}
