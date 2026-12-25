package com.example.aichinese.dto.plan;

import static com.example.aichinese.dto.DtoNormalization.immutableListOrEmpty;
import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.util.TextUtils.trimToNull;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import com.example.aichinese.dto.learn.LevelCheckNextRequest;
import com.example.aichinese.dto.learn.LevelCheckNextRequest.Answer;
import com.example.aichinese.entity.enums.PlanFocus;
import com.example.aichinese.entity.enums.PlanGoal;
import com.example.aichinese.entity.enums.PlanPace;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.PlanSelfLevel;
import com.example.aichinese.util.LanguageCodes;
import com.fasterxml.jackson.annotation.JsonInclude;

/** Requests of the learning plan: the setup, a new goal, the class to take first, and a retaken level check. */
public final class PlanRequests {

    private PlanRequests() {
    }

    /** The goal as the setup (or "Update my goal") collects it. */
    public record GoalInput(
            @NotNull(message = "Pick your main reason.")
            PlanReason reason,

            @Size(max = GoalInput.MAX_REASON_TEXT, message = "Keep your reason to 120 characters.")
            String reasonText,

            @Size(max = 16, message = "Pick fewer goals.")
            List<@NotNull(message = "Goal must not be null.") PlanGoal> goals,

            @Size(max = GoalInput.MAX_GOAL_TEXT, message = "Keep your goal to 200 characters.")
            String goalText,

            LocalDate deadline,

            @NotNull(message = "Pick how much time you can give.")
            PlanPace pace,

            @Size(max = 2, message = "Pick up to 2 things to get better at.")
            List<@NotNull(message = "Focus must not be null.") PlanFocus> focus) {

        public static final int MAX_REASON_TEXT = 120;
        public static final int MAX_GOAL_TEXT = 200;

        public GoalInput {
            reasonText = trimToNull(reasonText);
            goals = immutableListOrEmpty(goals);
            goalText = trimToNull(goalText);
            focus = immutableListOrEmpty(focus);
        }

        @Override
        public String toString() {
            return "GoalInput[reason=" + reason
                    + ", reasonText=" + redactLength(reasonText)
                    + ", goals=" + goals.size()
                    + ", goalText=" + redactLength(goalText)
                    + ", deadline=" + deadline
                    + ", pace=" + pace
                    + ", focus=" + focus + "]";
        }
    }

    /**
     * The level check of the setup: where the student said they are, and either every answer of the finished check or
     * {@code skipped} for an explicit self-placement without answers or a run token.
     */
    public record LevelCheckInput(
            @NotNull(message = "Tell us how much Mandarin you know.")
            PlanSelfLevel selfLevel,

            boolean skipped,

            @Size(max = LevelCheckNextRequest.MAX_ANSWERS, message = LevelCheckNextRequest.TOO_MANY_ANSWERS)
            List<@NotNull(message = "Question is required.") @Valid Answer> answers,

            @Size(max = LevelCheckNextRequest.MAX_RUN_TOKEN_LENGTH, message = LevelCheckNextRequest.RESTART_MESSAGE)
            String runToken) {

        public LevelCheckInput {
            answers = immutableListOrEmpty(answers);
            runToken = trimToNull(runToken);
        }

        @Override
        public String toString() {
            return "LevelCheckInput[selfLevel=" + selfLevel
                    + ", skipped=" + skipped
                    + ", answers=" + answers.size()
                    + ", runToken=" + redactValue(runToken) + "]";
        }
    }

    /** "Build my plan"; {@code language} is the interface language SparkBot writes in. */
    public record BuildRequest(
            @NotNull(message = "Tell us about your goal.")
            @Valid
            GoalInput goal,

            @NotNull(message = "Tell us how much Mandarin you know.")
            @Valid
            LevelCheckInput levelCheck,

            @Size(max = 20, message = "Language preference must not exceed 20 characters.")
            String language,
            UUID operationId) {

        public BuildRequest {
            language = trimToNull(language);
        }

        @Override
        public String toString() {
            return "BuildRequest[goal=" + goal + ", levelCheck=" + levelCheck
                    + ", language=" + LanguageCodes.normalize(language) + "]";
        }
    }

    /** Confirmation keeps the draft id. Setup edits must require a draft even when the id still matches. */
    public record UpdateGoalRequest(
            @NotNull(message = "Tell us about your goal.")
            @Valid
            GoalInput goal,

            @Size(max = 20, message = "Language preference must not exceed 20 characters.")
            String language,
            @Positive(message = "Base plan id must be positive.") Long basePlanId,
            UUID operationId,
            @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean draftOnly) {

        public UpdateGoalRequest {
            language = trimToNull(language);
        }

        @Override
        public String toString() {
            return "UpdateGoalRequest[goal=" + goal + ", language=" + LanguageCodes.normalize(language)
                    + ", basePlanId=" + basePlanId + "]";
        }
    }

    /** "Pick this first" on the road map: one of the plan's classes, or null to go back to the plan's own order. */
    public record ClassPickRequest(
            @Positive(message = "Pick a class from your plan.")
            Long classId,
            boolean draftOnly) {
    }

    /** A retaken level check: every answer and the server-signed run token of that check. */
    public record RetakeRequest(
            @Size(max = LevelCheckNextRequest.MAX_ANSWERS, message = LevelCheckNextRequest.TOO_MANY_ANSWERS)
            List<@NotNull(message = "Question is required.") @Valid Answer> answers,

            @Size(max = 20, message = "Language preference must not exceed 20 characters.")
            String language,

            @Size(max = LevelCheckNextRequest.MAX_RUN_TOKEN_LENGTH, message = LevelCheckNextRequest.RESTART_MESSAGE)
            String runToken,
            @Positive(message = "Base plan id must be positive.") Long basePlanId,
            UUID operationId) {

        public RetakeRequest {
            answers = immutableListOrEmpty(answers);
            language = trimToNull(language);
            runToken = trimToNull(runToken);
        }

        @Override
        public String toString() {
            return "RetakeRequest[answers=" + answers.size()
                    + ", language=" + LanguageCodes.normalize(language)
                    + ", runToken=" + redactValue(runToken) + "]";
        }
    }
}
