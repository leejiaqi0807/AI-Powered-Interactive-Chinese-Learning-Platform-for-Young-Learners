package com.example.aichinese.service.plan;

import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PlanPace;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.repository.CoursePackageRepository.PlanClass;
import com.example.aichinese.service.ai.AiGateway;
import com.example.aichinese.service.ai.AiJson;
import com.example.aichinese.util.AiInputSanitizer;
import com.example.aichinese.util.EnumLookups;
import com.example.aichinese.util.PersonalDataRedactor;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * SparkBot's part of a plan, through the AI module's gateway (availability, safety check, quota and the AI-usage
 * log under "Learning plans"). It only summarises the goal, maps it to skills, orders the steps the system chose,
 * explains each step in one sentence, lists outcomes and names a first milestone for an unrealistic timeline. Every
 * id it returns is checked against the catalogue it was sent and an unknown one is dropped; an unknown level is
 * ignored. When SparkBot is unavailable (or the learner's AI limit for the minute or the day is reached) there is no
 * draft and the plan is built from rules.
 */
@Component
@RequiredArgsConstructor
public class PlanAdvisor {

    private static final int MAX_TITLE = 60;
    private static final int MAX_SUMMARY = 400;
    private static final int MAX_REASON = 220;
    private static final int MAX_ITEM = 120;
    private static final int MAX_SKILL = 40;
    private static final int MAX_MILESTONE = 300;
    /** How much of a class's description the prompt quotes. */
    private static final int MAX_CLASS_DESCRIPTION = 200;
    private static final int MAX_OUTCOMES = 6;
    private static final int MAX_WORK_ON = 4;
    private static final int MAX_STEPS = 20;

    private final AiGateway gateway;

    public Optional<PlanComposer.AiDraft> draft(
            User user,
            String sessionId,
            String language,
            PlanComposer.Goal goal,
            PlanComposer.Placement placement,
            PlanComposer.Candidates candidates,
            LocalDate today) {
        String prompt = prompt(goal, placement, candidates, today, language);
        try {
            var result = gateway.execute(AiGateway.AiCall.json(
                    user, sessionId, AiFeatureKey.LEARNING_PLAN, language, prompt,
                    json -> {
                        if (!(json.get("steps") instanceof List<?>)) {
                            return null;
                        }
                        var draft = parse(json, candidates);
                        return draft.summary() == null ? null : draft;
                    }));
            return Optional.ofNullable(result.value());
        } catch (ResponseStatusException exception) {
            if (exception.getStatusCode() == TOO_MANY_REQUESTS) {
                // The AI limit of the minute or the day: the plan is still built, from rules.
                return Optional.empty();
            }
            throw exception;
        }
    }

    // Prompt

    private static String prompt(
            PlanComposer.Goal goal,
            PlanComposer.Placement placement,
            PlanComposer.Candidates candidates,
            LocalDate today,
            String language) {
        StringBuilder prompt = new StringBuilder();
        prompt.append("Help plan a MandarinSpark learning path. Follow the supplied placement and completed work. For a new learner, introduce sound, pinyin and meaning before testing.")
                .append(" The platform already chose the Learn units and the level; you only summarise the goal, map it")
                .append(" to skills, order the steps and explain them. Use only the ids listed below.\n");
        prompt.append("Main reason: ").append(word(goal.reason()));
        if (goal.reasonText() != null) {
            prompt.append(" (in their words: \"").append(goal.reasonText()).append("\")");
        }
        prompt.append(".\nGoals they picked: ").append(words(goal.effectiveGoals())).append(".\n");
        if (goal.ownWords() != null) {
            prompt.append("Their goal in their own words: \"").append(goal.ownWords()).append("\".\n");
        }
        if (goal.deadline() != null) {
            prompt.append("Deadline: ").append(goal.deadline())
                    .append(" (days from today: ").append(ChronoUnit.DAYS.between(today, goal.deadline())).append(").\n");
        } else {
            prompt.append("No deadline.\n");
        }
        prompt.append("Time they can give each day: ").append(timeBand(goal.pace())).append(".\n");
        if (!goal.focus().isEmpty()) {
            prompt.append("They want to get better at: ").append(words(goal.focus())).append(".\n");
        }
        prompt.append(placement.checked() ? "Level check: " : "Self-selected level: ").append(levelName(placement.level()))
                .append(placement.headStart() && !placement.knownSkills().isEmpty() ? " with a head start" : "");
        if (!placement.knownSkills().isEmpty()) {
            prompt.append("; already knows ").append(words(placement.knownSkills()));
        }
        if (!placement.newSkills().isEmpty()) {
            prompt.append("; new: ").append(words(placement.newSkills()));
        }
        prompt.append(".\nLearn units of the plan, required, in this order:\n");
        for (PlanCatalogue.Unit unit : candidates.units()) {
            prompt.append("- U").append(unit.id()).append(": Unit ").append(unit.number()).append(" \"")
                    .append(unit.title()).append(" ").append(unit.titleZh()).append("\" (")
                    .append(levelName(MandarinLevel.forPathLevel(unit.level()))).append("; lessons: ")
                    .append(unit.lessonTitles())
                    .append(")\n");
        }
        var classes = candidates.classes().stream().collect(Collectors.partitioningBy(PlanClass::joined));
        var joinedClasses = classes.get(true);
        var optionalClasses = classes.get(false);
        // The candidates hold fewer joined classes than a plan has places.
        int maxOptional = PlanComposer.MAX_PLAN_CLASSES - joinedClasses.size();
        if (!joinedClasses.isEmpty()) {
            prompt.append("Classes the student already joined (include these):\n");
            appendClassOptions(prompt, joinedClasses);
        }
        if (!optionalClasses.isEmpty()) {
            prompt.append("Optional classes the student may add (at most ").append(maxOptional).append("):\n");
            appendClassOptions(prompt, optionalClasses);
        }
        prompt.append("Write every text in the learner's language (").append(language).append(").")
                .append(" Return JSON with keys: goalTitle (at most 6 words, e.g. \"Travel to Shanghai\"),")
                .append(" summary (one or two sentences to the student, in the second person, saying what they want to")
                .append(" be able to do), workOn (2 to 4 short skill topics the goal needs, e.g. \"food words\"),")
                .append(" targetLevel (BEGINNER_1, BEGINNER_2, ELEMENTARY or INTERMEDIATE).")
                .append(" Stay between the levels of the first and the last unit in the plan,")
                .append(" steps (the plan in order: every U id above in the same order, plus up to ")
                .append(PlanComposer.MAX_PLAN_CLASSES)
                .append(" C ids placed where they help most — keeping every joined class; each item {id, reason} with")
                .append(" reason one short sentence on why the step helps")
                .append(" this goal), outcomes (4 to 6 short things they should be able to do by the end, each starting")
                .append(" with a verb), unrealistic (true only when the goal cannot be reached in the time given, such")
                .append(" as fluency in a few weeks), milestone (only when unrealistic: one sentence with a first")
                .append(" milestone they can reach by the deadline). Never promise results or grades.");
        return prompt.toString();
    }

    private static void appendClassOptions(StringBuilder prompt, List<PlanClass> options) {
        for (PlanClass option : options) {
            // A cut through an address can leave a fragment the gateway can no longer recognize.
            String description = PersonalDataRedactor.sanitizeAndRedact(option.description(), MAX_CLASS_DESCRIPTION);
            prompt.append("- C").append(option.id()).append(": \"")
                    .append(AiInputSanitizer.sanitizeShort(option.title())).append("\" (")
                    .append(TextUtils.defaultIfBlank(AiInputSanitizer.sanitizeShort(option.topicName()), "general"))
                    .append(option.bestAfterUnit() != null ? "; best after Unit " + option.bestAfterUnit() : "")
                    .append(option.joined() ? "; the student already joined it" : "").append("): ")
                    .append(TextUtils.defaultIfBlank(description, ""))
                    .append("\n");
        }
    }

    /** The band the learner picked, as the setup shows it ("1–2 hours a day"), never minutes of our own. */
    private static String timeBand(PlanPace pace) {
        return switch (pace) {
            case UNDER_30_MIN -> "under 30 minutes a day";
            case MINUTES_30_TO_60 -> "30–60 minutes a day";
            case HOURS_1_TO_2 -> "1–2 hours a day";
            case HOURS_2_PLUS -> "2+ hours a day";
        };
    }

    /** An enum constant as lower-case words ("order food"). */
    private static String word(Enum<?> value) {
        return value.name().toLowerCase(Locale.ROOT).replace('_', ' ');
    }

    /** Enum constants as lower-case words, comma-separated ("order food, ask directions"). */
    private static String words(List<? extends Enum<?>> values) {
        return values.stream().map(PlanAdvisor::word).collect(Collectors.joining(", "));
    }

    private static String levelName(MandarinLevel level) {
        return switch (level) {
            case INTERMEDIATE -> "Intermediate (HSK 4+)";
            case ELEMENTARY -> "Elementary (HSK 3)";
            case BEGINNER_2 -> "Beginner 2 (HSK 2)";
            case BEGINNER_1 -> "Beginner 1 (HSK 1)";
            case NEW_TO_MANDARIN -> "New to Mandarin";
        };
    }

    // Validation

    /** Keeps only what can be trusted: known ids (each once), a known level, and texts within their limits. */
    public static PlanComposer.AiDraft parse(Map<String, Object> json, PlanComposer.Candidates candidates) {
        Set<Long> unitIds = candidates.units().stream().map(PlanCatalogue.Unit::id).collect(Collectors.toCollection(HashSet::new));
        Set<Long> classIds = candidates.classes().stream().map(PlanClass::id).collect(Collectors.toCollection(HashSet::new));
        // By the step an id names, not its spelling: "U12" and "u012" are the same unit.
        List<PlanComposer.DraftStep> steps = new ArrayList<>();
        for (Map<?, ?> item : AiJson.objects(json, "steps", MAX_STEPS, item -> item)) {
            String id = AiJson.text(item, "id");
            PlanStepKind kind = id == null ? null : switch (Character.toUpperCase(id.charAt(0))) {
                case 'U' -> PlanStepKind.LEARN_UNIT;
                case 'C' -> PlanStepKind.CLASS;
                default -> null;
            };
            Long refId = kind == null ? null : parseId(id.substring(1));
            if (refId != null && (kind == PlanStepKind.CLASS ? classIds : unitIds).remove(refId)) {
                steps.add(new PlanComposer.DraftStep(kind, refId, clip(AiJson.text(item, "reason"), MAX_REASON)));
            }
        }
        MandarinLevel target = EnumLookups.tryFrom(MandarinLevel.class, AiJson.text(json, "targetLevel")).orElse(null);
        boolean unrealistic = "true".equalsIgnoreCase(String.valueOf(json.get("unrealistic")));
        return new PlanComposer.AiDraft(
                clip(AiJson.text(json, "goalTitle"), MAX_TITLE),
                clip(AiJson.text(json, "summary"), MAX_SUMMARY),
                AiJson.strings(json, "workOn").stream().limit(MAX_WORK_ON).map(text -> clip(text, MAX_SKILL)).toList(),
                target,
                steps,
                AiJson.strings(json, "outcomes").stream().limit(MAX_OUTCOMES).map(text -> clip(text, MAX_ITEM)).toList(),
                unrealistic,
                unrealistic ? clip(AiJson.text(json, "milestone"), MAX_MILESTONE) : null);
    }

    private static Long parseId(String digits) {
        try {
            return Long.valueOf(digits.strip());
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    /** One line (PlanCodec stores lists one item per line) of at most {@code max} characters; null when blank. */
    private static String clip(String text, int max) {
        return TextUtils.safeTruncate(TextUtils.collapseWhitespaceToNull(text), max);
    }
}
