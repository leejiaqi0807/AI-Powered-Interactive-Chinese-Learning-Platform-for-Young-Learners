package com.example.aichinese.service.plan;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PlanFocus;
import com.example.aichinese.entity.enums.PlanGoal;
import com.example.aichinese.entity.enums.PlanPace;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.PlanSelfLevel;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.repository.CoursePackageRepository.PlanClass;

/**
 * The rules that decide a plan; SparkBot never does. From the goal, the level check placement and the catalogue:
 * <ul>
 *   <li>the Learn units: from the student's current unit to the furthest unit a goal needs (the path opens in order,
 *       so every unit in between is part of the plan), and at least into the level after the placed one;</li>
 *   <li>lower levels stay optional on the map, and HSK 1 starts with a sound review;</li>
 *   <li>classes are optional: joined classes ("In My classes") and one or two others that cover a goal the Learn units
 *       do not, are made for the student's reason to learn, or fit the student's focus;</li>
 *   <li>the Learn steps' weeks from the daily time: a lesson takes its minutes, three times over with practice and review
 *       (once for a quick review), against the minutes a week the daily time gives
 *       ({@link PlanPace#planningMinutesPerWeek()});</li>
 *   <li>the plan's weeks are calendar weeks from its first day: to the goal date (the days divided by 7, rounded up),
 *       or without a date the Learn steps' weeks and one more for review.</li>
 * </ul>
 * An {@link AiDraft} may then choose and order the classes among the candidates and add its texts; Learn units always
 * stay in path order.
 */
public final class PlanComposer {

    /** The latest goal date the setup accepts, in days from today (the calendar offers up to two years). */
    public static final int MAX_GOAL_DAYS = 730;

    /** A lesson's minutes, again in practice sets and once more in reviews. */
    private static final int STUDY_FACTOR = 3;
    /** The calendar weeks to the latest goal date: 730 days is 105 weeks, a started week counting in full. */
    private static final int MAX_WEEKS = Math.ceilDiv(MAX_GOAL_DAYS, 7);
    private static final int MAX_JOINED_CLASSES = 2;
    private static final int MAX_CLASS_CANDIDATES = 5;
    static final int MAX_PLAN_CLASSES = 3;
    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]+");

    private PlanComposer() {
    }

    /** What the student told the setup about their goal. */
    public record Goal(
            PlanReason reason,
            String reasonText,
            List<PlanGoal> picks,
            String ownWords,
            LocalDate deadline,
            PlanPace pace,
            List<PlanFocus> focus) {

        public Goal {
            picks = List.copyOf(new LinkedHashSet<>(picks));
            focus = List.copyOf(new LinkedHashSet<>(focus));
        }

        /** The goals the plan works towards: the picks, or the reason's defaults when there are none. */
        public List<PlanGoal> effectiveGoals() {
            List<PlanGoal> named = picks.stream().filter(goal -> goal != PlanGoal.NOT_SURE).toList();
            return named.isEmpty() ? reason.defaultGoals() : named;
        }

        /**
         * This goal for a plan that starts {@code startsOn}. A plan is never built towards a date that is not after its
         * first day: a stored goal whose date has passed (a retake rebuilding an older plan) is planned as if the
         * student had chosen "No deadline", and they can pick a new date with "Update my goal".
         */
        public Goal startingOn(LocalDate startsOn) {
            return deadline == null || deadline.isAfter(startsOn)
                    ? this
                    : new Goal(reason, reasonText, picks, ownWords, null, pace, focus);
        }
    }

    /**
     * The calendar weeks from {@code today} to {@code deadline}: the days divided by 7, a started week counting in full
     * (Mon 18 May to Sat 18 Jul is 61 days, 9 weeks); at least one; null without a date.
     */
    public static Integer weeksToDeadline(LocalDate today, LocalDate deadline) {
        return deadline == null ? null : (int) Math.max(1, Math.ceilDiv(ChronoUnit.DAYS.between(today, deadline), 7));
    }

    /**
     * A self-selected level or a graded check. Only the latter contributes skill evidence. The path starts at the
     * level, except in a plan that goes on with lessons below it (see {@link #onPathOf}).
     */
    public record Placement(
            PlanSelfLevel selfLevel,
            MandarinLevel level,
            List<LevelCheckSkill> knownSkills,
            List<LevelCheckSkill> newSkills,
            int answered,
            boolean checked,
            int pathStartLevel) {

        public Placement(PlanSelfLevel selfLevel, MandarinLevel level, List<LevelCheckSkill> knownSkills,
                List<LevelCheckSkill> newSkills, int answered, boolean checked) {
            this(selfLevel, level, knownSkills, newSkills, answered, checked, level.pathLevel());
        }

        /** The same level on a path that began earlier. */
        Placement startingAt(int earlierLevel) {
            return new Placement(selfLevel, level, knownSkills, newSkills, answered, checked, earlierLevel);
        }

        /** The learner has a starting level above Pre-HSK. */
        public boolean headStart() {
            return level != MandarinLevel.NEW_TO_MANDARIN;
        }

        /** Self-selected HSK 1 and checks with demonstrated skills start with a quick review. */
        boolean reviewsUnitOne() {
            return level == MandarinLevel.BEGINNER_1 && (!checked || !knownSkills.isEmpty());
        }
    }

    /** What SparkBot wrote and chose; every reference has already been checked against the candidates. */
    public record AiDraft(
            String goalTitle,
            String summary,
            List<String> workOn,
            MandarinLevel targetLevel,
            List<DraftStep> steps,
            List<String> outcomes,
            boolean unrealistic,
            String milestone) {
    }

    public record DraftStep(PlanStepKind kind, Long refId, String reason) {
    }

    /**
     * The Learn units the plan needs, the classes SparkBot may choose from, and the goals that need no class: a unit of
     * the plan, one already finished or one of a level the learner starts above teaches them.
     */
    public record Candidates(List<PlanCatalogue.Unit> units, List<PlanClass> classes, Set<PlanGoal> covered) {
    }

    public record Step(
            PlanStepKind kind,
            Long refId,
            String title,
            String reason,
            Set<PlanGoal> goals,
            boolean quickReview,
            int weekFrom,
            int weekTo) {
    }

    /** {@code milestoneWeek} is null when the path fits the time there is. */
    public record Composed(
            List<Step> steps,
            MandarinLevel targetLevel,
            int contentWeeks,
            int totalWeeks,
            Integer milestoneWeek) {
    }

    // Candidates

    public static Candidates candidates(Goal goal, Placement placement, PlanCatalogue.Catalogue catalogue) {
        List<PlanCatalogue.Unit> units = learnUnits(goal, placement, catalogue.units().stream()
                .filter(unit -> unit.level() >= placement.pathStartLevel()).toList());
        Set<PlanGoal> covered = EnumSet.noneOf(PlanGoal.class);
        Stream.concat(units.stream(), catalogue.units().stream()
                        .filter(unit -> unit.done() || unit.level() < placement.pathStartLevel()))
                .forEach(unit -> covered.addAll(goalsOf(goal, unit.text())));
        return new Candidates(units, rankedClasses(goal, covered, units, catalogue.classes()), covered);
    }

    /**
     * Every lesson on the learner's path is done and {@code next} finds nothing else. The finished plan is kept then: its
     * replacement would hold no lesson and could never make progress. {@code pathStartLevel} is where the plan's path
     * began: a later check can place the learner above every published unit.
     */
    static boolean pathFinished(int pathStartLevel, PlanCatalogue.Catalogue catalogue, Candidates next) {
        return catalogue.units().stream().anyMatch(unit -> unit.level() >= pathStartLevel)
                && !lessonsLeft(pathStartLevel, catalogue) && next.units().isEmpty()
                && next.classes().stream().noneMatch(PlanClass::joined);
    }

    /**
     * {@code placement} for the next plan of a learner whose plan began at {@code planStartLevel}: when no lesson is left
     * to do from the placed level on, but there is below it on that plan's path, the next one begins there too.
     */
    static Placement onPathOf(int planStartLevel, Placement placement, PlanCatalogue.Catalogue catalogue) {
        return !lessonsLeft(placement.pathStartLevel(), catalogue) && lessonsLeft(planStartLevel, catalogue)
                ? placement.startingAt(planStartLevel) : placement;
    }

    /** Whether a published lesson from {@code pathStartLevel} on is still to do. */
    private static boolean lessonsLeft(int pathStartLevel, PlanCatalogue.Catalogue catalogue) {
        return catalogue.units().stream().anyMatch(unit -> unit.level() >= pathStartLevel && !unit.done());
    }

    /**
     * From the first unit not done to the furthest unit a goal needs, and at least into the level after the placed one
     * (a learner placed at HSK 1 works towards HSK 2), or to the placed level when the path has nothing after it. A
     * learner who has finished the levels before the next unit gets the reach of one placed at that unit's level, and so
     * does a beginner whose goals no unit ahead teaches: they would get a plan of a single unit.
     */
    private static List<PlanCatalogue.Unit> learnUnits(Goal goal, Placement placement, List<PlanCatalogue.Unit> units) {
        int start = firstIndex(units, unit -> !unit.done());
        if (start < 0) {
            return List.of();
        }
        int furthest = -1;
        for (PlanGoal planGoal : goal.effectiveGoals()) {
            furthest = Math.max(furthest, firstIndex(units, unit -> matches(planGoal, unit.text())
                    || (planGoal == PlanGoal.ORDER_FOOD && startsAWord(List.of("want"), unit.text()))));
        }
        int end = Math.max(start, furthest);
        int nextLevel = units.get(start).level();
        int reachedLevel = nextLevel > placement.pathStartLevel() || furthest < start
                ? nextLevel : Math.min(nextLevel, placement.level().hsk());
        int reach = firstIndex(units, unit -> unit.level() > reachedLevel);
        // At the highest available level include the entire remaining band.
        end = Math.max(end, reach >= 0 ? reach : units.size() - 1);
        // A stage is a manageable slice of a longer path. The next plan continues at the first unfinished unit.
        if (units.size() > 12) {
            int unitBudget = placement.level() == MandarinLevel.NEW_TO_MANDARIN ? 4 : 6;
            end = Math.min(end, start + unitBudget - 1);
        }
        return List.copyOf(units.subList(start, end + 1));
    }

    /** The index of the first unit that passes {@code test}, or -1. */
    private static int firstIndex(List<PlanCatalogue.Unit> units, Predicate<PlanCatalogue.Unit> test) {
        return IntStream.range(0, units.size()).filter(index -> test.test(units.get(index))).findFirst().orElse(-1);
    }

    /**
     * Classes by how well they fit: joined classes first (up to two, whatever their score), then the others scoring at
     * least 2: 2 for a goal no Learn unit covers, 2 for the theme of the student's reason, 1 for any other goal
     * they match, 1 for the focus. A goal nothing else covers decides first, then the theme: words that several themes
     * share ("meet", "canteen") must not put a campus class before the travel classes in a traveller's plan. Of two that
     * are level on both, the one this plan prepares for comes first ({@link #isForLater}).
     */
    private static List<PlanClass> rankedClasses(
            Goal goal, Set<PlanGoal> covered, List<PlanCatalogue.Unit> units, List<PlanClass> classes) {
        Map<Long, ClassFit> fits = new HashMap<>();
        for (PlanClass option : classes) {
            String text = classText(option);
            Set<PlanGoal> goals = goalsOf(goal, text);
            int uncovered = (int) goals.stream().filter(planGoal -> !covered.contains(planGoal)).count();
            boolean theme = ofReason(goal, option);
            boolean focus = goal.focus().stream().anyMatch(skill -> startsAWord(skill.keywords(), text));
            fits.put(option.id(), new ClassFit(TaskMatch.priority(goal, option), uncovered, theme, !isForLater(option, units),
                    goals.size() + uncovered + (theme ? 2 : 0) + (focus ? 1 : 0)));
        }
        Comparator<PlanClass> bestFirst = Comparator.comparing(option -> fits.get(option.id()), ClassFit.BEST_FIRST);
        Stream<PlanClass> joined = classes.stream()
                .filter(PlanClass::joined)
                .sorted(bestFirst)
                .limit(MAX_JOINED_CLASSES);
        Stream<PlanClass> others = classes.stream()
                .filter(option -> !option.joined() && (fits.get(option.id()).score() >= 2 || fits.get(option.id()).priority() > 0))
                .sorted(bestFirst);
        return Stream.concat(joined, others).limit(MAX_CLASS_CANDIDATES).toList();
    }

    /**
     * The rule-based choice: the joined classes and the best other class (two when Learn leaves two goals open), capped
     * at {@link #MAX_PLAN_CLASSES}. A class is chosen for the goals still open after the ones before it, then for the
     * theme of the reason, so two classes for the same goals do not leave out the one made for the reason, then because
     * this plan prepares for it.
     */
    private static List<PlanClass> ruleClasses(Goal goal, Candidates candidates) {
        Set<PlanGoal> open = EnumSet.noneOf(PlanGoal.class);
        open.addAll(goal.effectiveGoals());
        open.removeAll(candidates.covered());
        int otherClasses = open.size() >= 2 ? 2 : 1;
        List<PlanClass> chosen = new ArrayList<>(candidates.classes().stream().filter(PlanClass::joined).toList());
        chosen.forEach(joined -> open.removeAll(goalsOf(goal, classText(joined))));
        // Best first, and of equals the first is taken.
        List<PlanClass> others = new ArrayList<>(candidates.classes().stream().filter(option -> !option.joined()).toList());
        Comparator<PlanClass> fit = Comparator
                .<PlanClass>comparingInt(option -> TaskMatch.priority(goal, option))
                    .thenComparingLong(option -> goalsOf(goal, classText(option)).stream().filter(open::contains).count())
                .thenComparing(option -> ofReason(goal, option))
                .thenComparing(option -> !isForLater(option, candidates.units()));
        for (int picked = 0; picked < otherClasses && !others.isEmpty(); picked++) {
            PlanClass next = others.stream().max(fit).orElseThrow();
            others.remove(next);
            chosen.add(next);
            open.removeAll(goalsOf(goal, classText(next)));
        }
        return chosen.stream().limit(MAX_PLAN_CLASSES).toList();
    }

    /** Whether the class is best taken after a unit that comes later than the last one of the plan. */
    private static boolean isForLater(PlanClass option, List<PlanCatalogue.Unit> units) {
        return option.bestAfterUnit() != null && !units.isEmpty() && option.bestAfterUnit() > units.getLast().number();
    }

    /** Whether the class is on the theme of the student's reason. */
    private static boolean ofReason(Goal goal, PlanClass option) {
        return option.topicName() != null && option.topicName().equals(goal.reason().classTheme());
    }

    // Compose

    /**
     * The plan: Learn units in path order with the classes placed after the unit they back up (SparkBot's placement
     * when it chose them), week ranges from the daily time, the target level and, for a goal date too close for the
     * path (or a goal SparkBot finds unrealistic), a first milestone. With a date the plan has exactly the calendar
     * weeks to it (a too-close date's milestone is that date; the Learn steps after it come later); without one it has
     * the Learn steps' weeks and a review week.
     */
    public static Composed compose(
            Goal goal,
            Placement placement,
            Candidates candidates,
            Optional<AiDraft> draft,
            LocalDate today) {
        List<PlanCatalogue.Unit> units = candidates.units();
        Map<StepRef, String> reasons = new HashMap<>();
        draft.ifPresent(found -> found.steps().forEach(step -> reasons.put(new StepRef(step.kind(), step.refId()), step.reason())));

        StudyCalendar calendar = new StudyCalendar(goal.pace(), today, goal.deadline());
        List<Step> learnSteps = new ArrayList<>();
        for (PlanCatalogue.Unit unit : units) {
            boolean quickReview = unit.number() == 1 && placement.reviewsUnitOne();
            var weeks = calendar.addUnit(unit, quickReview);
            learnSteps.add(new Step(PlanStepKind.LEARN_UNIT, unit.id(), unit.title(),
                    reasons.get(new StepRef(PlanStepKind.LEARN_UNIT, unit.id())), goalsOf(goal, unit.text()), quickReview,
                    weeks.from(), weeks.to()));
        }
        int contentWeeks = calendar.contentWeeks();

        Map<PlanClass, Long> anchors = classAnchors(goal, candidates, draft, learnSteps);
        List<Step> steps = withClasses(goal, learnSteps, anchors, reasons, contentWeeks);

        Schedule schedule = schedule(contentWeeks, weeksToDeadline(today, goal.deadline()),
                draft.map(AiDraft::unrealistic).orElse(false));

        return new Composed(steps, targetLevel(placement, units, draft), contentWeeks,
                schedule.totalWeeks(), schedule.milestoneWeek());
    }

    /** Assigns weeks in path order, both at composition and when a draft starts on a later day. */
    static final class StudyCalendar {
        private final int minutesPerWeek;
        private final long minutesToDeadline;
        private final int firstWeekAfterDeadline;
        private long minutes;

        StudyCalendar(PlanPace pace, LocalDate startsOn, LocalDate deadline) {
            minutesPerWeek = pace.planningMinutesPerWeek();
            // A partial week counts in full on the calendar, but gives only its actual days of study.
            minutesToDeadline = deadline == null ? Long.MAX_VALUE
                    : ChronoUnit.DAYS.between(startsOn, deadline) * minutesPerWeek / 7;
            firstWeekAfterDeadline = deadline == null ? 0 : weeksToDeadline(startsOn, deadline) + 1;
        }

        record Weeks(int from, int to) {
        }

        Weeks addUnit(PlanCatalogue.Unit unit, boolean quickReview) {
            if (unit.done()) {
                // A restored prerequisite can bring back a completed unit. It never opens a new week.
                int week = contentWeeks();
                return new Weeks(week, week);
            }
            int from = weekOfMinute(minutes + 1);
            minutes += Math.max(1, unit.remainingMinutes()) * (quickReview ? 1L : STUDY_FACTOR);
            return new Weeks(from, contentWeeks());
        }

        int contentWeeks() {
            return weekOfMinute(minutes);
        }

        private int weekOfMinute(long minute) {
            long week = Math.ceilDiv(minute, minutesPerWeek);
            if (minute > minutesToDeadline) {
                week = Math.max(week, firstWeekAfterDeadline);
            }
            return Math.clamp(week, 1, MAX_WEEKS);
        }
    }

    /**
     * The Learn steps with each class after the Learn unit it backs up (joined classes first); a class that backs up
     * none goes with the first unit.
     */
    private static List<Step> withClasses(Goal goal, List<Step> learnSteps,
            Map<PlanClass, Long> anchors, Map<StepRef, String> reasons, int contentWeeks) {
        List<PlanClass> classes = anchors.keySet().stream()
                .sorted(Comparator.comparing(option -> !option.joined())).toList();
        List<Step> steps = new ArrayList<>(learnSteps.size() + classes.size());
        if (learnSteps.isEmpty()) {
            classes.forEach(option -> steps.add(classStep(goal, option, reasons, 1, contentWeeks)));
            return steps;
        }
        Map<Long, List<PlanClass>> classesByUnit = new HashMap<>();
        learnSteps.forEach(learn -> classesByUnit.put(learn.refId(), new ArrayList<>()));
        List<PlanClass> withFirstUnit = classesByUnit.get(learnSteps.getFirst().refId());
        classes.forEach(option -> classesByUnit.getOrDefault(anchors.get(option), withFirstUnit).add(option));
        for (Step learn : learnSteps) {
            steps.add(learn);
            classesByUnit.get(learn.refId())
                    .forEach(option -> steps.add(classStep(goal, option, reasons, learn.weekFrom(), contentWeeks)));
        }
        return steps;
    }

    record Schedule(int totalWeeks, Integer milestoneWeek) {
    }

    /**
     * The plan's length: the weeks to its goal date, or without one the Learn steps' weeks and one more for review. The
     * first milestone is the last of these weeks with a Learn step, for a goal that is {@code unrealistic} or whose
     * date comes before the end of the Learn steps.
     */
    static Schedule schedule(int contentWeeks, Integer weeksToDeadline, boolean unrealistic) {
        int totalWeeks = weeksToDeadline != null ? weeksToDeadline : Math.min(MAX_WEEKS, contentWeeks + 1);
        boolean needsMilestone = unrealistic || contentWeeks > totalWeeks;
        return new Schedule(totalWeeks, needsMilestone ? Math.min(contentWeeks, totalWeeks) : null);
    }

    /** The days from a plan's first day to {@code day}: 0 when a new platform time zone has moved it before that. */
    static long daysInto(LocalDate startsOn, LocalDate day) {
        return Math.max(0, ChronoUnit.DAYS.between(startsOn, day));
    }

    /**
     * The calendar week of a plan {@code day} is in: the 7-day blocks from the plan's first day (Sat 9 May to Sat 18
     * Jul is 10 weeks, Mon 18 May is week 2), the last week once the plan has ended.
     */
    public static int weekOf(LocalDate startsOn, LocalDate day, int totalWeeks) {
        return (int) Math.min(totalWeeks, daysInto(startsOn, day) / 7 + 1);
    }

    /**
     * The plan's classes in order, each with the Learn unit it backs up: SparkBot's choice and placement when it chose
     * classes (a class backs up the unit before it in SparkBot's order, none when it comes before every unit), else the
     * rules' ({@link #ruleClasses}, {@link #ruleAnchor}). Joined classes are never dropped even if SparkBot omits them.
     */
    private static Map<PlanClass, Long> classAnchors(
            Goal goal, Candidates candidates, Optional<AiDraft> draft, List<Step> learnSteps) {
        Map<PlanClass, Long> anchors = new LinkedHashMap<>();
        if (draft.isEmpty() || draft.get().steps().stream().noneMatch(step -> step.kind() == PlanStepKind.CLASS)) {
            ruleClasses(goal, candidates)
                    .forEach(option -> anchors.put(option, ruleAnchor(goal, candidates.units(), learnSteps, option)));
            return anchors;
        }
        Map<Long, PlanClass> byId = new HashMap<>();
        candidates.classes().forEach(option -> byId.put(option.id(), option));
        // The joined classes keep their places, also those SparkBot left out. Its optional ones share the rest.
        long optionalPlaces = MAX_PLAN_CLASSES - candidates.classes().stream().filter(PlanClass::joined).count();
        Long anchor = null;
        // Reserve the top direct task even when an advisor omits it from the draft.
        for (PlanClass direct : candidates.classes()) {
            int priority = TaskMatch.priority(goal, direct);
            if (!direct.joined() && optionalPlaces > 0 && priority >= 3) {
                // Honour the advisor's pick when it serves a goal just as directly.
                PlanClass match = draft.get().steps().stream()
                        .filter(step -> step.kind() == PlanStepKind.CLASS)
                        .map(step -> byId.get(step.refId()))
                        .filter(option -> option != null && !option.joined() && TaskMatch.priority(goal, option) >= priority)
                        .findFirst().orElse(direct);
                anchors.put(match, ruleAnchor(goal, candidates.units(), learnSteps, match));
                optionalPlaces--;
                break;
            }
        }
        for (DraftStep step : draft.get().steps()) {
            if (step.kind() == PlanStepKind.LEARN_UNIT) {
                anchor = step.refId();
                continue;
            }
            PlanClass option = byId.get(step.refId());
            if (option == null) {
                continue;
            }
            if (option.joined()) {
                anchors.put(option, anchor);
            } else if (anchors.containsKey(option)) {
                anchors.put(option, anchor);
            } else if (optionalPlaces > 0) {
                anchors.put(option, anchor);
                optionalPlaces--;
            }
        }
        for (PlanClass option : candidates.classes()) {
            if (option.joined() && !anchors.containsKey(option)) {
                anchors.put(option, ruleAnchor(goal, candidates.units(), learnSteps, option));
            }
        }
        return anchors;
    }

    private static Step classStep(
            Goal goal, PlanClass option, Map<StepRef, String> reasons, int weekFrom, int contentWeeks) {
        return new Step(PlanStepKind.CLASS, option.id(), option.title(), reasons.get(new StepRef(PlanStepKind.CLASS, option.id())),
                goalsOf(goal, classText(option)), false, weekFrom, contentWeeks);
    }

    /**
     * A class backs up its authored {@code bestAfterUnit} when that unit is in the plan, and the last unit when it comes
     * later. Any other class backs up the first Learn unit that shares one of its goals, else none (null).
     */
    private static Long ruleAnchor(
            Goal goal, List<PlanCatalogue.Unit> units, List<Step> learnSteps, PlanClass option) {
        if (option.bestAfterUnit() != null) {
            Optional<Long> authored = units.stream()
                    .filter(unit -> unit.number() == option.bestAfterUnit())
                    .map(PlanCatalogue.Unit::id)
                    .findFirst();
            if (authored.isPresent()) {
                return authored.get();
            }
            if (isForLater(option, units)) {
                return units.getLast().id();
            }
        }
        Set<PlanGoal> classGoals = goalsOf(goal, classText(option));
        return learnSteps.stream()
                .filter(step -> step.goals().stream().anyMatch(classGoals::contains))
                .map(Step::refId)
                .findFirst()
                .orElse(null);
    }

    /**
     * The level the plan's units reach (never below where the student is now). SparkBot may suggest a more realistic,
     * lower target, but never one above what the units teach, nor one before the first unit, which is nothing to work
     * towards: the placement stays as it was while the student moves on.
     */
    private static MandarinLevel targetLevel(
            Placement placement, List<PlanCatalogue.Unit> units, Optional<AiDraft> draft) {
        if (units.isEmpty()) {
            return placement.level();
        }
        MandarinLevel floor = atLeast(placement.level(), units.getFirst());
        MandarinLevel ceiling = atLeast(placement.level(), units.getLast());
        return draft.map(AiDraft::targetLevel)
                .filter(suggested -> suggested.compareTo(floor) >= 0 && suggested.compareTo(ceiling) <= 0)
                .orElse(ceiling);
    }

    private static MandarinLevel atLeast(MandarinLevel placed, PlanCatalogue.Unit unit) {
        MandarinLevel taught = MandarinLevel.forPathLevel(unit.level());
        return taught.compareTo(placed) > 0 ? taught : placed;
    }

    // Matching

    /** A goal matches a text when one of its keywords starts a word there ("number" matches "Numbers 1–10"). */
    public static boolean matches(PlanGoal goal, String text) {
        return startsAWord(goal.keywords(), text);
    }

    /** The goals the plan works towards that {@code text} matches. */
    private static Set<PlanGoal> goalsOf(Goal goal, String text) {
        return goal.effectiveGoals().stream()
                .filter(planGoal -> matches(planGoal, text))
                .collect(Collectors.toCollection(() -> EnumSet.noneOf(PlanGoal.class)));
    }

    private static boolean startsAWord(List<String> keywords, String text) {
        Matcher words = WORD.matcher(text);
        while (words.find()) {
            for (String keyword : keywords) {
                if (text.regionMatches(true, words.start(), keyword, 0, keyword.length())) {
                    return true;
                }
            }
        }
        return false;
    }

    private static String classText(PlanClass option) {
        return Stream.of(option.title(), option.description(), option.topicName())
                .filter(Objects::nonNull).collect(Collectors.joining(" · "));
    }

    private record ClassFit(int priority, int uncoveredGoals, boolean theme, boolean fitsThePlan, int score) {
        static final Comparator<ClassFit> BEST_FIRST = Comparator.comparingInt(ClassFit::priority)
                .thenComparingInt(ClassFit::uncoveredGoals)
                .thenComparing(ClassFit::theme).thenComparing(ClassFit::fitsThePlan).thenComparingInt(ClassFit::score)
                .reversed();
    }

    /** Unit and class primary keys belong to different tables. */
    private record StepRef(PlanStepKind kind, Long id) {
    }
}
