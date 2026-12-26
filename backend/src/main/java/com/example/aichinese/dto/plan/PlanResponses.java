package com.example.aichinese.dto.plan;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.sizeOrZero;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;

import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PlanFocus;
import com.example.aichinese.entity.enums.PlanGoal;
import com.example.aichinese.entity.enums.PlanPace;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.PlanSelfLevel;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.entity.enums.PracticeType;

import io.swagger.v3.oas.annotations.media.DiscriminatorMapping;
import io.swagger.v3.oas.annotations.media.Schema;

/**
 * What the learning plan pages show. Texts SparkBot wrote are null in a plan built from rules: the pages then write
 * them from the goals (keys the interface translates). Progress always comes from the student's real completions.
 */
public final class PlanResponses {

    private PlanResponses() {
    }

    /**
     * STARTS_TODAY: the plan's first day, its daily goal not reached yet; BEHIND: progress is under the time that has
     * passed, and either one of the last days before today went without the daily goal or it is well under; CLASSES_LEFT:
     * every Learn lesson is done and only lessons of joined classes remain, which have no pace to keep and no date to miss.
     */
    public enum PlanStatus { STARTS_TODAY, ON_TRACK, BEHIND, CLASSES_LEFT, COMPLETE, NO_LESSONS }

    /** UNAVAILABLE: a unit or class that left the catalogue since the plan was built. */
    public enum StepStatus { DONE, IN_PROGRESS, NEXT, LATER, IN_MY_CLASSES, OPTIONAL, ARCHIVED, UNAVAILABLE }

    /** This week's to-dos: Learn lessons done this plan week, the next lesson, a practice set and Xiaomei. */
    public enum TaskKind { LEARN_DONE, LEARN_NEXT, CLASS_NEXT, PRACTICE, XIAOMEI }

    // Setup options

    /**
     * {@code today} is the platform's day (LearnClock), the one a goal date is checked against: the goal form counts its
     * spans ("in 2 weeks") and its earliest and latest dates from it, not from the browser's day. {@code checkStarts}
     * maps each self-reported level to the adaptive check's starting level as a single source of truth.
     */
    public record Options(
            List<ReasonOption> reasons,
            List<PaceBand> paces,
            Map<PlanSelfLevel, MandarinLevel> checkStarts,
            int goalTextMax,
            LocalDate today) {
    }

    /** A reason and the goals the setup suggests for it. */
    public record ReasonOption(PlanReason key, List<PlanGoal> goals) {
    }

    /**
     * A band of "Time I can give each day" in minutes a day ("1–2 hours a day"); {@code maxMinutesPerDay} is null for
     * the open-ended "2+ hours". The setup offers these, and a plan carries the one it was built for.
     */
    public record PaceBand(PlanPace key, int minMinutesPerDay, Integer maxMinutesPerDay) {

        public static PaceBand of(PlanPace pace) {
            return new PaceBand(pace, pace.minMinutesPerDay(), pace.maxMinutesPerDay());
        }
    }

    // The plan

    /**
     * {@code today} is the platform's day the plan was read on (LearnClock): the page tells a goal date that has passed
     * by it, as the server does, not by the browser's day. {@code sparkBotCanHelp}: the plan was built from rules, and
     * a rebuild for the same goal would now ask SparkBot (it works, today's AI requests are not used up and the safety
     * check lets the learner's words through). {@code reported}: the learner has reported what SparkBot wrote for this
     * plan. {@code pickedClassId} is the optional class the learner picked to take first, null when they have not picked
     * one or the pick no longer applies (the class was joined or left the catalogue, or it is the only one left).
     * {@code pathFinished}: nothing is left to learn on the path or in a joined class, so the plan is kept and a new goal
     * waits until more is published.
     */
    public record Plan(
            long id,
            boolean aiAssisted,
            boolean sparkBotCanHelp,
            boolean reported,
            Goal goal,
            Level level,
            Weeks weeks,
            Progress progress,
            PaceBand pace,
            List<Step> steps,
            List<String> outcomes,
            Milestone milestone,
            List<WeekTask> thisWeek,
            Kept kept,
            LocalDate today,
            Long pickedClassId,
            boolean pathFinished) {

        @Override
        public String toString() {
            return "Plan[aiAssisted=" + aiAssisted + ", sparkBotCanHelp=" + sparkBotCanHelp + ", reported=" + reported
                    + ", goal=" + goal + ", level=" + level + ", weeks=" + weeks
                    + ", progress=" + progress + ", pace=" + pace + ", steps=" + sizeOrZero(steps)
                    + ", outcomes=" + sizeOrZero(outcomes) + ", milestone=" + milestone
                    + ", thisWeek=" + sizeOrZero(thisWeek) + ", kept=" + kept + ", today=" + today
                    + ", pickedClassId=" + pickedClassId + ", pathFinished=" + pathFinished + "]";
        }
    }

    /**
     * {@code title}, {@code summary} and {@code workOn} are SparkBot's (null / empty when built from rules);
     * {@code goals} are the goals the plan works towards (the picks, or the reason's defaults).
     */
    public record Goal(
            String title,
            String summary,
            PlanReason reason,
            String reasonText,
            List<PlanGoal> picks,
            List<PlanGoal> goals,
            String ownWords,
            LocalDate deadline,
            List<PlanFocus> focus,
            List<String> workOn) {

        @Override
        public String toString() {
            return "Goal[title=" + redactLength(title)
                    + ", summary=" + redactLength(summary)
                    + ", reason=" + reason
                    + ", reasonText=" + redactLength(reasonText)
                    + ", picks=" + picks
                    + ", goals=" + goals
                    + ", ownWords=" + redactLength(ownWords)
                    + ", deadline=" + deadline
                    + ", focus=" + focus
                    + ", workOn=" + sizeOrZero(workOn) + "]";
        }
    }

    public record Level(
            MandarinLevel placed,
            MandarinLevel target,
            boolean targetReached,
            boolean selfSelected,
            List<LevelCheckSkill> knownSkills,
            List<LevelCheckSkill> newSkills) {
    }

    /**
     * Calendar weeks counted from the plan's first day: {@code total} is the days to the goal date divided by 7, rounded
     * up (from the daily time without a date); {@code current} counts the 7-day blocks from the first day (and stays at
     * the last week once the plan has ended); {@code content} is the week the last Learn step should end, the weeks
     * after it are review and practice.
     */
    public record Weeks(int current, int total, int content) {
    }

    /**
     * {@code percent}: lessons done in the plan's Learn units and joined classes; {@code daysThisWeek}: days of this plan
     * week with the daily goal reached; {@code daysBehind}: days of this plan week before today without it, none while
     * progress keeps up with the time that has passed;
     * {@code lessonsAdded}: the way to the plan's units leads through a unit published after the plan was built (or the
     * plan has no lessons while the path does). Its lessons count once the plan is rebuilt. A class the learner finished
     * counts like a joined one after they left it.
     */
    public record Progress(int percent, PlanStatus status, int daysThisWeek, int daysBehind, boolean lessonsAdded) {
    }

    /**
     * One step with its live progress. A Learn unit has its number, Chinese title and next lesson; a class has whether
     * the learner is in it (a finished one stays DONE after they left it), its next lesson once joined, and
     * {@code bestAfterUnit}, the Learn unit the class is best taken after (the class's own setting, null when it has
     * none). {@code reason} is SparkBot's "Why"; a rule-based plan explains the step with {@code goals}.
     */
    public record Step(
            int position,
            PlanStepKind kind,
            Long refId,
            String title,
            String titleZh,
            Integer unitNumber,
            int lessonCount,
            int completedCount,
            int percent,
            StepStatus status,
            boolean joined,
            boolean quickReview,
            int weekFrom,
            int weekTo,
            Integer bestAfterUnit,
            String reason,
            List<PlanGoal> goals,
            NextLesson nextLesson) {

        @Override
        public String toString() {
            return "Step[position=" + position + ", kind=" + kind + ", refId=" + refId + ", title=" + title
                    + ", titleZh=" + titleZh + ", unitNumber=" + unitNumber + ", lessonCount=" + lessonCount
                    + ", completedCount=" + completedCount + ", percent=" + percent + ", status=" + status
                    + ", joined=" + joined + ", quickReview=" + quickReview + ", weekFrom=" + weekFrom
                    + ", weekTo=" + weekTo + ", bestAfterUnit=" + bestAfterUnit
                    + ", reason=" + redactLength(reason)
                    + ", goals=" + goals + ", nextLesson=" + nextLesson + "]";
        }
    }

    /**
     * What to play next in a step: a lesson of the Learn unit, or, for the unit behind an open level checkpoint, that
     * checkpoint ({@code kind} CHECKPOINT); for a joined class, its next lesson ({@code kind} LESSON).
     */
    public record NextLesson(Long id, String title, LearnLessonKind kind) {
    }

    /**
     * The first milestone of an ambitious plan: its date, SparkBot's sentence (null from rules) and the Learn steps due
     * by then.
     */
    public record Milestone(LocalDate date, String text, List<Integer> stepPositions) {

        @Override
        public String toString() {
            return "Milestone[date=" + date + ", text=" + redactLength(text)
                    + ", stepPositions=" + stepPositions + "]";
        }
    }

    /** Discriminated this-week to-dos matching the frontend union without nullable placeholder fields. */
    @JsonTypeInfo(
            use = JsonTypeInfo.Id.NAME,
            include = JsonTypeInfo.As.EXISTING_PROPERTY,
            property = "kind")
    @JsonSubTypes({
            @JsonSubTypes.Type(value = WeekTask.LearnDone.class, name = "LEARN_DONE"),
            @JsonSubTypes.Type(value = WeekTask.LearnNext.class, name = "LEARN_NEXT"),
            @JsonSubTypes.Type(value = WeekTask.ClassNext.class, name = "CLASS_NEXT"),
            @JsonSubTypes.Type(value = WeekTask.Practice.class, name = "PRACTICE"),
            @JsonSubTypes.Type(value = WeekTask.Xiaomei.class, name = "XIAOMEI")
    })
    @Schema(
            oneOf = {
                    WeekTask.LearnDone.class,
                    WeekTask.LearnNext.class,
                    WeekTask.ClassNext.class,
                    WeekTask.Practice.class,
                    WeekTask.Xiaomei.class
            },
            discriminatorProperty = "kind",
            discriminatorMapping = {
                    @DiscriminatorMapping(value = "LEARN_DONE", schema = WeekTask.LearnDone.class),
                    @DiscriminatorMapping(value = "LEARN_NEXT", schema = WeekTask.LearnNext.class),
                    @DiscriminatorMapping(value = "CLASS_NEXT", schema = WeekTask.ClassNext.class),
                    @DiscriminatorMapping(value = "PRACTICE", schema = WeekTask.Practice.class),
                    @DiscriminatorMapping(value = "XIAOMEI", schema = WeekTask.Xiaomei.class)
            })
    public sealed interface WeekTask
            permits WeekTask.LearnDone, WeekTask.LearnNext, WeekTask.ClassNext, WeekTask.Practice, WeekTask.Xiaomei {

        @JsonProperty("kind")
        TaskKind kind();

        record LearnDone(String title, LocalDate doneOn) implements WeekTask {
            @Override
            public TaskKind kind() {
                return TaskKind.LEARN_DONE;
            }
        }

        record LearnNext(String title, int minutes, Long lessonId, LearnLessonKind lessonKind) implements WeekTask {
            @Override
            public TaskKind kind() {
                return TaskKind.LEARN_NEXT;
            }
        }

        record ClassNext(String title, Long lessonId, String classTitle, Long classId) implements WeekTask {
            @Override
            public TaskKind kind() {
                return TaskKind.CLASS_NEXT;
            }
        }

        record Practice(String title, PracticeType practiceType, Long practiceSetId) implements WeekTask {
            @Override
            public TaskKind kind() {
                return TaskKind.PRACTICE;
            }
        }

        record Xiaomei(boolean done, boolean textConversationAvailable) implements WeekTask {
            @Override
            public TaskKind kind() {
                return TaskKind.XIAOMEI;
            }
        }
    }

    /** What the student has done overall (the road map's "so far"; progress is never lost when the goal changes). */
    public record Kept(int lessons, int practiceSets) {
    }

    // Touchpoints

    /** The plan at a glance for Progress and a retaken level check; {@code plan} is null without a plan. */
    public record Overview(Summary plan) {
    }

    /**
     * {@code milestoneDate}: the first milestone of an ambitious plan (null without one); {@code daysBehind}: as in
     * {@link Progress}; {@code today}: the platform's day the summary was read on (LearnClock), so Progress and Home judge
     * expired plans the same way as the server.
     */
    @Schema(name = "LearningPlanSummary")
    public record Summary(
            long id,
            String goalTitle,
            PlanReason reason,
            LocalDate deadline,
            LocalDate milestoneDate,
            int week,
            int totalWeeks,
            int percent,
            PlanStatus status,
            int daysBehind,
            MandarinLevel level,
            MandarinLevel targetLevel,
            OptionalClass optionalClass,
            PracticeSuggestion practice,
            LocalDate today,
            boolean pathFinished) {

        @Override
        public String toString() {
            return "Summary[goalTitle=" + redactLength(goalTitle) + ", reason=" + reason
                    + ", deadline=" + deadline + ", milestoneDate=" + milestoneDate + ", week=" + week
                    + ", totalWeeks=" + totalWeeks + ", percent=" + percent + ", status=" + status
                    + ", daysBehind=" + daysBehind + ", level=" + level + ", targetLevel=" + targetLevel
                    + ", optionalClass=" + optionalClass + ", practice=" + practice + ", today=" + today
                    + ", pathFinished=" + pathFinished + "]";
        }
    }

    /**
     * The optional class not joined yet that comes first (the one the learner picked, else the plan's first), for
     * "Optional · Everyday Conversations"; {@code bestAfterUnit} is the class's own "Best after Unit N" (null when it has
     * none).
     */
    public record OptionalClass(Long classId, String title, int weekFrom, Integer bestAfterUnit) {
    }

    /** A Practice set from the student's focus that is not done yet. */
    public record PracticeSuggestion(PracticeType type, Long setId, String title) {
    }

    // Level check retake

    /**
     * The new level; {@code changed} when the level (or Beginner 1 quick-review eligibility) changed and the plan was
     * rebuilt. {@code pathFinished}: as on the plan, no new goal can be set until more lessons are published.
     */
    public record RetakeResult(MandarinLevel level, boolean changed, boolean pathFinished) {
    }
}
