package com.example.aichinese.dto.plan;

import static com.example.aichinese.dto.DtoNormalization.redactValue;

import java.util.List;

import com.example.aichinese.dto.account.EmailConfirmationResponse;
import com.example.aichinese.dto.learn.StopState;
import com.example.aichinese.dto.learn.TodayResponse;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.PlanSetupState;

import io.swagger.v3.oas.annotations.media.Schema;

/**
 * Everything the student Home shows in one request: the greeting, today's XP and streak week, the e-mail
 * confirmation state, the next lesson (in the plan, or the next open Learn lesson without one) and the plan at a
 * glance. The welcome checklist gives way to real work as soon as there is progress, a class or a waiting mistake.
 */
public record HomeResponse(
        String firstName,
        TodayResponse today,
        boolean firstTime,
        boolean hasPublishedLessons,
        boolean textConversationAvailable,
        EmailConfirmationResponse email,
        PlanSetupState setupState,
        NextLesson next,
        ClassLesson nextClass,
        PlanResponses.Summary plan) {

    @Override
    public String toString() {
        return "HomeResponse[firstName=" + redactValue(firstName)
                + ", today=" + today
                + ", firstTime=" + firstTime
                + ", hasPublishedLessons=" + hasPublishedLessons
                + ", email=" + email
                + ", setupState=" + setupState
                + ", next=" + next
                + ", plan=" + plan + "]";
    }

    /**
     * The big "Next in your plan" tile: the lesson, where it is in its unit, a key phrase from it ({@code character}
     * is its first hanzi for the 田字格 tile) and the unit's stops for the mini path. {@code inPlan}: one of the plan's
     * Learn units is still to do, so the path leads through the plan, also when the lesson's own unit was published after
     * the plan was built (false without a plan, and once the path goes on past the plan's units). {@code level} is the
     * path level of its unit.
     *
     * <p>A level checkpoint is the gate of its level, so it is shown with the level: {@code level} is the level it
     * closes and {@code stops} are that level's units ({@code position} = unit number, all done); the unit fields name
     * the level's last unit, which it follows. {@code inPlan} is true while the plan has a unit behind it to do.
     */
    @Schema(name = "HomeNextLesson")
    public record NextLesson(
            Long lessonId,
            String title,
            LearnLessonKind kind,
            int level,
            int unitNumber,
            String unitTitle,
            String unitTitleZh,
            int minutes,
            int xpReward,
            String character,
            Phrase phrase,
            List<Stop> stops,
            boolean quickReview,
            int unitMinutesLeft,
            boolean inPlan) {
    }

    @Schema(name = "HomeClassLesson")
    public record ClassLesson(Long classId, String classTitle, Long lessonId, String lessonTitle) {
    }

    @Schema(name = "HomeLessonPhrase")
    public record Phrase(String hanzi, String meaning) {
    }

    /** A step of the mini path: a lesson of the unit, or for a checkpoint a unit of its level. */
    @Schema(name = "HomeLessonStop")
    public record Stop(Long id, int position, StopState state, boolean current) {
    }
}
