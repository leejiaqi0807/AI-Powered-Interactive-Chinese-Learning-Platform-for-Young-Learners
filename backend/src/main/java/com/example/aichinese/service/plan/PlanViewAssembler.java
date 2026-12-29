package com.example.aichinese.service.plan;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Component;

import com.example.aichinese.dto.classes.ClassResponses;
import com.example.aichinese.dto.learn.LearnPathResponse;
import com.example.aichinese.dto.learn.StopState;
import com.example.aichinese.dto.learn.TodayResponse;
import com.example.aichinese.dto.learn.UnitState;
import com.example.aichinese.dto.plan.PlanResponses;
import com.example.aichinese.entity.LearnLessonCompletion;
import com.example.aichinese.entity.LearningPlan;
import com.example.aichinese.entity.LearningPlanStep;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PlanFocus;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.AiResponseReportRepository;
import com.example.aichinese.repository.AiUsageLogRepository;
import com.example.aichinese.repository.ClassEnrolmentRepository;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.LearningPlanStepRepository;
import com.example.aichinese.repository.PracticeCompletionRepository;
import com.example.aichinese.service.ContentSafetyService;
import com.example.aichinese.service.RewardRules;
import com.example.aichinese.service.ai.AiHelperStatusService;
import com.example.aichinese.service.classes.StudentClassService;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.service.learn.LearnPathService;
import com.example.aichinese.service.learn.PracticeSetDirectory;
import com.example.aichinese.service.learn.XpService;

import lombok.RequiredArgsConstructor;

/**
 * Turns a stored plan into what the pages show, with live progress: each step's state from the Learn path and the
 * joined classes, the plan's percentage, the plan week, the days of this week with the daily goal reached, this
 * week's to-dos and the first milestone.
 */
@Component
@RequiredArgsConstructor
class PlanViewAssembler {

    /** Progress may trail the time passed by this many points and still be "on track". */
    private static final int ON_TRACK_TOLERANCE = 10;
    /** This week's to-dos list at most this many of the lessons done in the plan week. */
    private static final int DONE_TASKS = 2;

    private final LearningPlanStepRepository stepRepository;
    private final LearnPathService learnPath;
    private final ClassEnrolmentRepository enrolments;
    private final CoursePackageRepository classes;
    private final StudentClassService studentClassService;
    private final PracticeSetDirectory practiceSets;
    private final XpService xpService;
    private final LearnLessonCompletionRepository completionRepository;
    private final PracticeCompletionRepository practiceCompletionRepository;
    private final AiUsageLogRepository aiUsageLogRepository;
    private final AiResponseReportRepository aiResponseReportRepository;
    private final AiHelperStatusService aiStatus;
    private final ContentSafetyService contentSafety;
    private final LearnClock clock;

    /** The stored steps, catalogue and progress for the learner's plan, read once per request. */
    record Live(
            List<LearningPlanStep> planSteps,
            LearnPathResponse path,
            Map<Long, LearnPathResponse.Unit> units,
            Map<Long, CoursePackageRepository.OptionalClass> optionalClasses,
            Map<Long, ClassResponses.MyClassCard> joined,
            List<TodayResponse.Day> goalWeek) {

        LocalDate today() {
            return goalWeek.getLast().date();
        }

        /** The units the learner has to do; the levels before the plan's start are optional review. */
        Stream<LearnPathResponse.Unit> requiredUnits() {
            return path.levels().stream().filter(level -> !level.optionalReview())
                    .flatMap(level -> level.units().stream())
                    .filter(unit -> unit.lessonCount() > 0);
        }
    }

    Live live(StudentProfile student, LearningPlan plan) {
        List<LearningPlanStep> planSteps = plan == null ? List.of() : stepRepository.findByPlanIdOrderByPositionAsc(plan.getId());
        Set<Long> classIds = new HashSet<>();
        for (LearningPlanStep step : planSteps) {
            if (step.getStepKind() == PlanStepKind.CLASS) {
                classIds.add(step.getRefId());
            }
        }
        Map<Long, ClassResponses.MyClassCard> joined = studentClassService.joinedCards(student, classIds).stream()
                .collect(Collectors.toMap(card -> card.summary().id(), Function.identity()));
        classIds.removeAll(joined.keySet());
        var optional = classIds.isEmpty() ? List.<CoursePackageRepository.OptionalClass>of()
                : classes.findOptionalClasses(student.getId(), classIds);
        LearnPathResponse path = learnPath.path(student, plan == null ? 1 : plan.getPathStartLevel());
        var units = unitsFrom(path, 1)
                .collect(Collectors.toMap(LearnPathResponse.Unit::id, Function.identity()));
        return new Live(planSteps, path, units, optional.stream()
                .collect(Collectors.toMap(CoursePackageRepository.OptionalClass::id, Function.identity())),
                joined, xpService.goalWeek(student, clock.today()));
    }

    // Whole plan

    PlanResponses.Plan plan(StudentProfile student, LearningPlan plan) {
        Live live = live(student, plan);
        List<PlanResponses.Step> steps = steps(live);
        PlanComposer.Goal goal = PlanCodec.goal(plan);
        Long userId = student.getUser().getId();
        boolean pathFinished = pathFinished(student, plan, live.path());
        return new PlanResponses.Plan(
                plan.getId(),
                plan.isAiAssisted(),
                !plan.isAiAssisted() && !pathFinished && sparkBotCanHelp(goal, userId),
                plan.isAiAssisted() && aiResponseReportRepository.existsByStudentUserIdAndFeatureKeyAndItemRef(
                        userId, AiFeatureKey.LEARNING_PLAN, plan.getId().toString()),
                new PlanResponses.Goal(goalTitle(plan), plan.getGoalSummary(), goal.reason(), goal.reasonText(),
                        goal.picks(), goal.effectiveGoals(), goal.ownWords(), goal.deadline(), goal.focus(),
                        PlanCodec.lines(plan.getWorkOn())),
                new PlanResponses.Level(plan.getPlacedLevel(), plan.getTargetLevel(),
                        targetReached(plan.getTargetLevel(), live.path()), plan.getLevelCheckedAt() == null,
                        PlanCodec.skills(plan.getKnownSkills()), PlanCodec.skills(plan.getNewSkills())),
                weeks(plan, live.today()),
                progress(plan, steps, live),
                PlanResponses.PaceBand.of(plan.getPace()),
                steps,
                PlanCodec.lines(plan.getOutcomes()),
                milestone(plan, steps, live.today()),
                thisWeek(student, plan, live, goal.focus()),
                // Lessons as the path counts them: a bonus chest or a passed checkpoint is not a lesson.
                new PlanResponses.Kept(
                        (int) completionRepository.countByStudentIdAndLessonKinds(
                                student.getId(), LearnLessonKind.COUNTED_AS_LESSONS),
                        (int) practiceCompletionRepository.countDoneSets(student.getId())),
                live.today(),
                pickedClass(plan, steps),
                pathFinished);
    }

    /** Whether SparkBot can be asked about this goal now. The safety check may keep the learner's own words from it. */
    private boolean sparkBotCanHelp(PlanComposer.Goal goal, Long userId) {
        return aiStatus.canHelpWithPlan(userId)
                && !contentSafety.blocksAiRequest(goal.reasonText()) && !contentSafety.blocksAiRequest(goal.ownWords());
    }

    private static Stream<LearnPathResponse.Unit> unitsFrom(LearnPathResponse path, int startLevel) {
        return path.levels().stream().filter(level -> level.level() >= startLevel)
                .flatMap(level -> level.units().stream()).filter(unit -> unit.lessonCount() > 0);
    }

    /** The read side of {@link PlanComposer#pathFinished}. A retake can put a new goal below the old path's start. */
    static boolean learnFinished(LearningPlan plan, LearnPathResponse path) {
        int start = plan.getPathStartLevel();
        int earliest = Math.min(start, plan.getPlacedLevel().pathLevel());
        return unitsFrom(path, start).findAny().isPresent()
                && unitsFrom(path, earliest).allMatch(unit -> unit.state() == UnitState.DONE);
    }

    private boolean pathFinished(StudentProfile student, LearningPlan plan, LearnPathResponse path) {
        // A learner may have joined another class since the plan was built.
        return learnFinished(plan, path) && enrolments.nextClassLesson(student.getId()).isEmpty();
    }

    boolean pathFinished(StudentProfile student, LearningPlan plan) {
        return pathFinished(student, plan, learnPath.path(student, plan.getPathStartLevel()));
    }

    /**
     * The optional class the learner picked to take first, while the pick still means something: the class is one of
     * the plan's optional classes (not joined, still in the catalogue) and there is another to choose from.
     */
    private static Long pickedClass(LearningPlan plan, List<PlanResponses.Step> steps) {
        Long picked = plan.getPickedClassId();
        if (picked == null) {
            return null;
        }
        List<PlanResponses.Step> optional = steps.stream()
                .filter(step -> step.status() == PlanResponses.StepStatus.OPTIONAL)
                .toList();
        return optional.size() > 1 && optional.stream().anyMatch(step -> picked.equals(step.refId())) ? picked : null;
    }

    /** The goal editor accepts either text field for "Something else". Named reasons are translated by the page. */
    private static String goalTitle(LearningPlan plan) {
        if (plan.getGoalTitle() != null || plan.getReason() != PlanReason.OTHER) {
            return plan.getGoalTitle();
        }
        return plan.getReasonText() != null ? plan.getReasonText() : plan.getGoalText();
    }

    // At a glance

    PlanResponses.Summary summary(StudentProfile student, LearningPlan plan) {
        Live live = live(student, plan);
        return summary(plan, live, pathFinished(student, plan, live.path()));
    }

    PlanResponses.Summary summary(LearningPlan plan, Live live, boolean pathFinished) {
        List<PlanResponses.Step> steps = steps(live);
        PlanResponses.Weeks weeks = weeks(plan, live.today());
        PlanResponses.Progress progress = progress(plan, steps, live);
        // The class the learner picked comes first; the others keep the plan's order.
        Long picked = plan.getPickedClassId();
        PlanResponses.OptionalClass optionalClass = steps.stream()
                .filter(step -> step.status() == PlanResponses.StepStatus.OPTIONAL)
                .min(Comparator.comparing(step -> !Objects.equals(step.refId(), picked)))
                .map(step -> new PlanResponses.OptionalClass(step.refId(), step.title(), step.weekFrom(), step.bestAfterUnit()))
                .orElse(null);
        PlanResponses.Milestone milestone = milestone(plan, steps, live.today());
        return new PlanResponses.Summary(
                plan.getId(),
                goalTitle(plan),
                plan.getReason(),
                plan.getDeadline(),
                milestone == null ? null : milestone.date(),
                weeks.current(),
                weeks.total(),
                progress.percent(),
                progress.status(),
                progress.daysBehind(),
                plan.getPlacedLevel(),
                plan.getTargetLevel(),
                optionalClass,
                practice(plan, PlanCodec.focus(plan)).findFirst().orElse(null),
                live.today(),
                pathFinished);
    }

    // Steps

    /**
     * A level checkpoint that is the path's next stop: every lesson of its level is done (so are its units), and the
     * path has no next lesson (a checkpoint is not one). It is the gate of its level: the next level opens once it is
     * passed, so it is the next step of whatever comes after it.
     */
    record OpenCheckpoint(LearnPathResponse.Level level, LearnPathResponse.Checkpoint checkpoint) {

        int minutes() {
            return LearnPathService.checkpointMinutes(checkpoint.questionCount());
        }

        /** The last unit of the level, which the checkpoint follows on the path. */
        LearnPathResponse.Unit lastUnit() {
            return level.units().getLast();
        }
    }

    static Optional<OpenCheckpoint> openCheckpoint(LearnPathResponse path) {
        if (path.nextLesson() != null) {
            return Optional.empty();
        }
        return path.levels().stream()
                .filter(level -> !level.optionalReview() && level.checkpoint() != null
                        && level.checkpoint().state() == StopState.AVAILABLE)
                .findFirst()
                .map(level -> new OpenCheckpoint(level, level.checkpoint()));
    }

    /**
     * Whether the plan leads through what is next on the path (a lesson or an open checkpoint): one of its Learn units,
     * still on the path, is not done yet. Such a unit has or follows the next stop, which the plan's current step offers
     * first ({@link #steps}), also when its own unit is not a step of the plan.
     */
    static boolean hasUnitNotDone(Live live) {
        return live.planSteps().stream()
                .filter(step -> step.getStepKind() == PlanStepKind.LEARN_UNIT)
                .map(step -> live.units().get(step.getRefId()))
                .filter(Objects::nonNull)
                .anyMatch(unit -> unit.state() != UnitState.DONE);
    }

    private static List<PlanResponses.Step> steps(Live live) {
        Optional<OpenCheckpoint> checkpoint = openCheckpoint(live.path());
        List<PlanResponses.Step> steps = new ArrayList<>();
        // The status of the next unit not done; null until the current unit (the first not done) is found. A started
        // current unit is in progress and the unit after it next; otherwise the current unit is next itself.
        PlanResponses.StepStatus following = null;
        for (LearningPlanStep step : live.planSteps()) {
            if (step.getStepKind() == PlanStepKind.CLASS) {
                steps.add(classStep(step, live));
                continue;
            }
            LearnPathResponse.Unit unit = live.units().get(step.getRefId());
            if (unit == null) {
                steps.add(unavailable(step));
                continue;
            }
            PlanResponses.StepStatus status;
            boolean current = false;
            if (unit.state() == UnitState.DONE) {
                status = PlanResponses.StepStatus.DONE;
            } else if (following == null) {
                current = true;
                boolean started = unit.completedCount() > 0;
                status = started ? PlanResponses.StepStatus.IN_PROGRESS : PlanResponses.StepStatus.NEXT;
                following = started ? PlanResponses.StepStatus.NEXT : PlanResponses.StepStatus.LATER;
            } else {
                status = following;
                following = PlanResponses.StepStatus.LATER;
            }
            steps.add(view(step, unit.title(), unit.titleZh(), unit.number(), unit.lessonCount(), unit.completedCount(),
                    status, false, null, current ? nextLesson(live.path(), checkpoint) : null));
        }
        return steps;
    }

    /**
     * A joined class with its progress and next lesson (as My classes shows it), a class of the catalogue the learner is
     * not in, or one that left it. A class they finished before leaving it stays done, until it gets more lessons.
     */
    private static PlanResponses.Step classStep(LearningPlanStep step, Live live) {
        ClassResponses.MyClassCard joined = live.joined().get(step.getRefId());
        if (joined == null) {
            var option = live.optionalClasses().get(step.getRefId());
            if (option == null) {
                return unavailable(step);
            }
            int done = option.finished() ? option.lessonCount() : 0;
            return view(step, option.title(), null, null, done, done,
                    option.finished() ? PlanResponses.StepStatus.DONE : PlanResponses.StepStatus.OPTIONAL, false,
                    option.bestAfterUnit(), null);
        }
        int lessons = joined.summary().lessonCount();
        PlanResponses.StepStatus status = PlanResponses.StepStatus.IN_MY_CLASSES;
        if (joined.archived()) {
            status = PlanResponses.StepStatus.ARCHIVED;
        } else if (lessons > 0 && joined.completedLessons() >= lessons) {
            status = PlanResponses.StepStatus.DONE;
        }
        ClassResponses.NextStep next = joined.nextStep();
        return view(step, joined.summary().title(), null, null, lessons, joined.completedLessons(), status, true,
                joined.summary().bestAfterUnit(), next == null ? null
                        : new PlanResponses.NextLesson(next.lessonId(), next.lessonTitle(), LearnLessonKind.LESSON));
    }

    /** A unit or class that left the catalogue since the plan was built. */
    private static PlanResponses.Step unavailable(LearningPlanStep step) {
        return view(step, step.getTitle(), null, null, 0, 0, PlanResponses.StepStatus.UNAVAILABLE, false, null, null);
    }

    /** What the plan stored about a step, with its title and progress as they are now. */
    private static PlanResponses.Step view(LearningPlanStep step, String title, String titleZh, Integer unitNumber,
            int lessonCount, int completedCount, PlanResponses.StepStatus status, boolean joined, Integer bestAfterUnit,
            PlanResponses.NextLesson next) {
        return new PlanResponses.Step(step.getPosition(), step.getStepKind(), step.getRefId(), title, titleZh, unitNumber,
                lessonCount, completedCount, RewardRules.progressPercent(completedCount, lessonCount), status, joined,
                step.isQuickReview(), step.getWeekFrom(), step.getWeekTo(), bestAfterUnit, step.getReason(),
                PlanCodec.goals(step), next);
    }

    /** The path's actual next stop, even when an earlier unit returned after the plan was built. */
    private static PlanResponses.NextLesson nextLesson(
            LearnPathResponse path, Optional<OpenCheckpoint> checkpoint) {
        return Optional.ofNullable(path.nextLesson())
                .map(stop -> new PlanResponses.NextLesson(stop.id(), stop.title(), stop.kind()))
                .or(() -> checkpoint.map(open -> new PlanResponses.NextLesson(
                        open.checkpoint().id(), open.checkpoint().title(), LearnLessonKind.CHECKPOINT)))
                .orElse(null);
    }

    /** The target level is behind the learner: its units are done and its checkpoint, if it has one, is passed. */
    private static boolean targetReached(MandarinLevel target, LearnPathResponse path) {
        List<LearnPathResponse.Level> levels = path.levels().stream()
                .filter(level -> MandarinLevel.forPathLevel(level.level()) == target).toList();
        return !levels.isEmpty() && levels.stream().allMatch(level ->
                level.units().stream().filter(unit -> unit.lessonCount() > 0).allMatch(unit -> unit.state() == UnitState.DONE)
                        && (level.checkpoint() == null || level.checkpoint().state() == StopState.DONE));
    }

    // Progress

    private static PlanResponses.Weeks weeks(LearningPlan plan, LocalDate today) {
        return new PlanResponses.Weeks(PlanComposer.weekOf(plan.getStartsOn(), today, plan.getTotalWeeks()),
                plan.getTotalWeeks(), plan.getContentWeeks());
    }

    /** The first day of the 7-day plan week {@code today} is in; these go on after the plan's last week. */
    private static LocalDate weekStart(LearningPlan plan, LocalDate today) {
        return plan.getStartsOn().plusWeeks(PlanComposer.daysInto(plan.getStartsOn(), today) / 7);
    }

    private record LessonTotals(int completed, int total, boolean hasLearnLessonsLeft) {
    }

    private static LessonTotals lessonTotals(List<PlanResponses.Step> steps) {
        int completed = 0;
        int total = 0;
        boolean hasLearnLessonsLeft = false;
        for (PlanResponses.Step step : steps) {
            if (step.status() == PlanResponses.StepStatus.UNAVAILABLE) {
                continue;
            }
            // Only finished classes keep counting after the learner leaves.
            if (step.kind() == PlanStepKind.CLASS && !step.joined() && step.status() != PlanResponses.StepStatus.DONE) {
                continue;
            }
            if (step.kind() == PlanStepKind.LEARN_UNIT && step.completedCount() < step.lessonCount()) {
                hasLearnLessonsLeft = true;
            }
            completed += step.completedCount();
            // Archived classes are read-only. Keep earned credit without requiring unreachable lessons.
            total += step.status() == PlanResponses.StepStatus.ARCHIVED ? step.completedCount() : step.lessonCount();
        }
        return new LessonTotals(completed, total, hasLearnLessonsLeft);
    }

    private static PlanResponses.Progress progress(LearningPlan plan, List<PlanResponses.Step> steps, Live live) {
        LessonTotals lessons = lessonTotals(steps);
        int percent = RewardRules.progressPercent(lessons.completed(), lessons.total());
        LocalDate today = live.today();
        LocalDate weekStart = weekStart(plan, today);
        int daysThisWeek = 0;
        int missedThisWeek = 0;
        // The current plan week is a suffix of the seven days on Home. Today can still be made up.
        for (TodayResponse.Day day : live.goalWeek()) {
            if (day.date().isBefore(weekStart)) {
                continue;
            }
            if (day.goalReached()) {
                daysThisWeek++;
            } else if (day.date().isBefore(today)) {
                missedThisWeek++;
            }
        }
        boolean lessonsAdded = lessonsAdded(live, steps);
        // A plan may lose every required lesson to unpublishing or have only optional classes left.
        if (lessons.total() == 0) {
            return new PlanResponses.Progress(0, PlanResponses.PlanStatus.NO_LESSONS, daysThisWeek, 0, lessonsAdded);
        }
        if (lessons.completed() >= lessons.total()) {
            return new PlanResponses.Progress(percent, PlanResponses.PlanStatus.COMPLETE, daysThisWeek, 0, false);
        }
        // Class lessons give no XP, so missed daily goals cannot measure class study.
        if (!lessons.hasLearnLessonsLeft()) {
            return new PlanResponses.Progress(percent, PlanResponses.PlanStatus.CLASSES_LEFT, daysThisWeek, 0, lessonsAdded);
        }
        long elapsed = PlanComposer.daysInto(plan.getStartsOn(), today);
        long plannedDays = plannedDays(plan);
        int expected = (int) Math.min(100, elapsed * 100 / plannedDays);
        // Compare exact fractions. Rounding the displayed percentage can hide a small shortfall.
        boolean trails = elapsed * lessons.total() > lessons.completed() * plannedDays;
        // All seven days count here: a new plan week alone does not put a learner who stays away back on track.
        boolean missedDay = live.goalWeek().stream().anyMatch(day -> !day.goalReached()
                && day.date().isBefore(today) && !day.date().isBefore(plan.getStartsOn()));
        PlanResponses.PlanStatus status;
        if (trails && missedDay) {
            status = PlanResponses.PlanStatus.BEHIND;
        } else if (elapsed == 0 && daysThisWeek == 0) {
            status = PlanResponses.PlanStatus.STARTS_TODAY;
        } else {
            // The percentage stands still while the learner does lessons the plan does not count yet.
            status = lessonsAdded || percent + ON_TRACK_TOLERANCE >= expected
                    ? PlanResponses.PlanStatus.ON_TRACK
                    : PlanResponses.PlanStatus.BEHIND;
        }
        return new PlanResponses.Progress(percent, status, daysThisWeek, trails ? missedThisWeek : 0, lessonsAdded);
    }

    /**
     * Whether the path has lessons to do that the plan does not count: before one of its units still to do, or anywhere
     * when the plan has no unit on the path at all.
     */
    private static boolean lessonsAdded(Live live, List<PlanResponses.Step> steps) {
        boolean withoutUnits = steps.stream().noneMatch(step -> step.kind() == PlanStepKind.LEARN_UNIT
                && step.status() != PlanResponses.StepStatus.UNAVAILABLE);
        Set<Long> planned = live.planSteps().stream().filter(step -> step.getStepKind() == PlanStepKind.LEARN_UNIT)
                .map(LearningPlanStep::getRefId).collect(Collectors.toSet());
        boolean added = false;
        for (LearnPathResponse.Unit unit : live.requiredUnits().toList()) {
            if (unit.state() == UnitState.DONE) {
                continue;
            }
            if (!planned.contains(unit.id())) {
                added = true;
            } else if (added) {
                return true;
            }
        }
        return added && withoutUnits;
    }

    /**
     * The days the whole plan is meant to take: to the goal date itself, not to the end of its week. When the lessons
     * need longer than that, the plan works towards a first milestone, so its pace is the lessons' own.
     */
    private static long plannedDays(LearningPlan plan) {
        if (plan.getContentWeeks() > plan.getTotalWeeks()) {
            return plan.getContentWeeks() * 7L;
        }
        long toDeadline = plan.getDeadline() == null ? 0 : ChronoUnit.DAYS.between(plan.getStartsOn(), plan.getDeadline());
        return toDeadline > 0 ? toDeadline : plan.getTotalWeeks() * 7L;
    }

    /**
     * The first milestone until its units are done or its day has passed; from then on the goal itself is what the plan
     * works towards.
     */
    private static PlanResponses.Milestone milestone(LearningPlan plan, List<PlanResponses.Step> steps, LocalDate today) {
        if (plan.getMilestoneWeek() == null) {
            return null;
        }
        int week = plan.getMilestoneWeek();
        // A goal date too close for the path (it falls in the milestone's last week) is the milestone's date; otherwise
        // the milestone ends its week.
        LocalDate date = plan.getDeadline() != null && !plan.getDeadline().isAfter(plan.getStartsOn().plusWeeks(week))
                ? plan.getDeadline()
                : plan.getStartsOn().plusWeeks(week).minusDays(1);
        if (date.isBefore(today)) {
            return null;
        }
        List<PlanResponses.Step> units = steps.stream()
                .filter(step -> step.kind() == PlanStepKind.LEARN_UNIT && step.weekTo() <= week).toList();
        if (units.isEmpty()) {
            units = steps.stream().filter(step -> step.kind() == PlanStepKind.LEARN_UNIT).limit(1).toList();
        }
        if (!units.isEmpty() && units.stream().allMatch(step -> step.status() == PlanResponses.StepStatus.DONE
                || step.status() == PlanResponses.StepStatus.UNAVAILABLE)) {
            return null;
        }
        return new PlanResponses.Milestone(date, plan.getMilestoneText(),
                units.stream().map(PlanResponses.Step::position).toList());
    }

    // This week

    private List<PlanResponses.WeekTask> thisWeek(
            StudentProfile student, LearningPlan plan, Live live, List<PlanFocus> focus) {
        LocalDateTime since = clock.startOf(weekStart(plan, live.today()));
        List<PlanResponses.WeekTask> tasks = new ArrayList<>();
        // Lessons and reviews, as the plan's progress counts them: an opened bonus chest or a passed checkpoint is
        // not one.
        completionRepository.findRecentCompletions(student.getId(), since, LearnLessonKind.COUNTED_AS_LESSONS,
                Pageable.ofSize(DONE_TASKS)).stream()
                .sorted(Comparator.comparing(LearnLessonCompletion::getFirstCompletedAt))
                .forEach(completion -> tasks.add(new PlanResponses.WeekTask.LearnDone(
                        completion.getLesson().getTitle(), clock.dayOf(completion.getFirstCompletedAt()))));
        LearnPathResponse.NextLesson next = live.path().nextLesson();
        if (next != null) {
            tasks.add(new PlanResponses.WeekTask.LearnNext(next.title(), next.minutes(), next.id(), next.kind()));
        } else {
            openCheckpoint(live.path()).ifPresent(open -> tasks.add(new PlanResponses.WeekTask.LearnNext(
                    open.checkpoint().title(), open.minutes(), open.checkpoint().id(), LearnLessonKind.CHECKPOINT)));
        }
        nextClass(live).ifPresent(card -> tasks.add(new PlanResponses.WeekTask.ClassNext(
                card.nextStep().lessonTitle(), card.nextStep().lessonId(), card.summary().title(), card.summary().id())));
        practice(plan, focus).forEach(practice ->
                tasks.add(new PlanResponses.WeekTask.Practice(practice.title(), practice.type(), practice.setId())));
        boolean talked = aiUsageLogRepository.existsByUserIdAndFeatureKeyAndStatusAndCreatedAtGreaterThanEqual(
                student.getUser().getId(), AiFeatureKey.XIAOMEI_CONVERSATION, AiRequestStatus.SUCCESS, since);
        tasks.add(new PlanResponses.WeekTask.Xiaomei(talked, aiStatus.canStartConversation(student.getUser().getId())));
        return tasks;
    }

    /** The joined class that takes the plan further: the first in road map order with a lesson left to do. */
    static Optional<ClassResponses.MyClassCard> nextClass(Live live) {
        return live.planSteps().stream()
                .filter(step -> step.getStepKind() == PlanStepKind.CLASS)
                .map(step -> live.joined().get(step.getRefId()))
                .filter(card -> card != null && card.nextStep() != null)
                .findFirst();
    }

    /** For each focus skill of the student, the first Practice set not done yet (none for speaking). */
    private Stream<PlanResponses.PracticeSuggestion> practice(LearningPlan plan, List<PlanFocus> skills) {
        return skills.stream()
                .filter(focus -> focus.practiceType() != null)
                .map(focus -> suggestion(plan, focus.practiceType()).or(() -> focus == PlanFocus.READING
                        ? suggestion(plan, PracticeType.MATCHING) : Optional.empty()))
                .flatMap(Optional::stream);
    }

    private Optional<PlanResponses.PracticeSuggestion> suggestion(LearningPlan plan, PracticeType type) {
        return practiceSets.firstUnfinished(type, plan)
                .map(set -> new PlanResponses.PracticeSuggestion(type, set.id(), set.title()));
    }
}
