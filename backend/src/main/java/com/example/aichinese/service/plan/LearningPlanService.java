package com.example.aichinese.service.plan;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BiFunction;
import java.util.function.Function;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.plan.PlanRequests;
import com.example.aichinese.dto.plan.PlanResponses;
import com.example.aichinese.entity.LearningPlan;
import com.example.aichinese.entity.LearningPlanStep;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PlanPace;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.PlanSelfLevel;
import com.example.aichinese.entity.enums.PlanSetupState;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.repository.LearningPlanStepRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.TransactionRunner;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.service.learn.LevelCheckService;
import com.example.aichinese.util.AiInputSanitizer;
import com.example.aichinese.util.LanguageCodes;
import com.example.aichinese.util.TextUtils;

import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;

/**
 * The student's learning plan: built at the end of the setup (or later from Home) and saved once the learner starts it,
 * rebuilt when the goal changes or a retaken level check changes the level, and read by Home, Progress and Find
 * classes. Levels are self-selected or assessed. Steps come from the catalogue and weeks from the
 * rules ({@link PlanComposer}); SparkBot only adds texts and orders classes ({@link PlanAdvisor}). Each rebuild keeps
 * the earlier versions, and progress (read from real completions) is never touched. The daily goal is an Account
 * setting: no plan changes it.
 *
 * <p>Until "Start my path" ({@link #confirm}), only the setup shows its draft and can change the goal
 * ({@link #updateGoal}). Deferring setup ({@link #skip}) removes the draft only when discard is requested.
 * A draft older than a day must be rebuilt before it can be started.
 */
@Service
@RequiredArgsConstructor
public class LearningPlanService {

    /** How long a built plan can wait for "Start my path". */
    private static final Duration DRAFT_LIFETIME = Duration.ofDays(1);
    /** During a draft, a retry must not start a second external request. */
    private static final Duration DRAFT_IN_PROGRESS = Duration.ofMinutes(2);
    /** The length of a step's stored title ({@code learning_plan_steps.title}). */
    private static final int MAX_STEP_TITLE = 200;
    private static final String PATH_FINISHED =
            "You have finished every lesson on your path. Set a new goal when more lessons are published.";
    private static final int MAX_REASON_TEXT = PlanRequests.GoalInput.MAX_REASON_TEXT;
    private static final int MAX_GOAL_TEXT = PlanRequests.GoalInput.MAX_GOAL_TEXT;

    private final StudentLearningAccessService accessService;
    private final LearningPlanRepository planRepository;
    private final LearningPlanStepRepository stepRepository;
    private final PlanCatalogue planCatalogue;
    private final PlanAdvisor planAdvisor;
    private final OperationReceipts receipts;
    private final PlanViewAssembler assembler;
    private final LevelCheckService levelCheckService;
    private final CurrentAccount currentAccount;
    private final LearnClock clock;
    private final TransactionRunner transactions;
    private final EntityManager entityManager;

    // Setup

    /** The choices of the setup (and of "Update my goal"). */
    public PlanResponses.Options options() {
        Map<PlanSelfLevel, MandarinLevel> checkStarts = new EnumMap<>(PlanSelfLevel.class);
        for (PlanSelfLevel level : PlanSelfLevel.values()) {
            checkStarts.put(level, level.checkStart());
        }
        return new PlanResponses.Options(
                Arrays.stream(PlanReason.values())
                        .map(reason -> new PlanResponses.ReasonOption(reason, reason.suggestedGoals()))
                        .toList(),
                Arrays.stream(PlanPace.values()).map(PlanResponses.PaceBand::of).toList(),
                checkStarts,
                MAX_GOAL_TEXT,
                // The day goal() checks a deadline against.
                clock.today());
    }

    /**
     * Deferring setup makes Home available. Only a request to discard a draft removes it; leaving the welcome
     * screen can preserve the draft another tab is using.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void skip(SecurityUserDetails currentUser, Long basePlanId, boolean discardDraft) {
        StudentProfile student = lockStudent(currentUser);
        if (basePlanId != null) {
            Optional<LearningPlan> draft = lockedDraft(student.getId());
            if (draft.isEmpty()) {
                if (lockedActive(student.getId()).isPresent()) throw planChanged();
                return; // Retrying a discard that already removed this draft.
            }
            requireSamePlan(draft.get(), basePlanId);
        }
        if (student.getPlanSetupState() == PlanSetupState.NOT_STARTED) {
            student.setPlanSetupState(PlanSetupState.SKIPPED);
        }
        student.setPlanSkipRevision(Math.incrementExact(student.getPlanSkipRevision()));
        if (discardDraft) {
            deleteDrafts(student.getId());
        }
    }

    /**
     * Build a draft using an explicit level or a completed check graded by the server.
     * Only {@link #confirm} makes that draft the learner's current plan.
     */
    public PlanResponses.Plan build(SecurityUserDetails currentUser, PlanRequests.BuildRequest request) {
        var submission = new Submission(request.operationId(), List.of("plan.build", request));
        var saved = completed(currentUser, submission);
        if (saved.isPresent()) {
            return planView(currentUser, saved.get());
        }
        Instant now = clock.now();
        LocalDate today = clock.dayAt(now);
        LocalDateTime checkedAt = clock.serverTimeAt(now);
        PlanComposer.Goal requestedGoal = goal(request.goal(), today);
        ComposeInputs inputs = transactions.readOnly(() -> {
            User user = currentAccount.require(currentUser);
            StudentProfile student = accessService.requireStudent(currentUser);
            if (active(student).isPresent()) {
                throw planChanged();
            }
            SetupSnapshot setup = setupSnapshotOf(student, draft(student).orElse(null));
            PlanComposer.Placement placement = placement(student.getId(), request.levelCheck());
            PlanComposer.Candidates candidates = PlanComposer.candidates(
                    requestedGoal, placement, planCatalogue.forNewPlan(student));
            return new ComposeInputs(user, null, setup, requestedGoal, placement,
                    placement.checked() ? checkedAt : null, candidates, today);
        });
        return planView(currentUser, compose(currentUser, inputs, request.language(), Change.BUILD, submission));
    }

    /**
     * "Update my goal": the level stays; the path is rebuilt from where the student is now. On My learning plan the
     * plan changes at once; before the learner has a plan, it rebuilds the setup's draft (the result screen's "Edit
     * goal"), which still waits for "Start my path".
     */
    public PlanResponses.Plan updateGoal(SecurityUserDetails currentUser, PlanRequests.UpdateGoalRequest request) {
        var submission = new Submission(request.operationId(), List.of("plan.goal", request));
        var saved = completed(currentUser, submission);
        if (saved.isPresent()) {
            return planView(currentUser, saved.get());
        }
        LocalDate today = clock.today();
        PlanComposer.Goal requestedGoal = goal(request.goal(), today);
        ComposeInputs inputs = transactions.readOnly(() -> {
            User user = currentAccount.require(currentUser);
            StudentProfile student = accessService.requireStudent(currentUser);
            Optional<LearningPlan> current = active(student);
            LearningPlan plan = current.or(() -> draft(student)).orElseThrow(LearningPlanService::noPlan);
            requireEditablePlan(plan, request.basePlanId(), request.draftOnly());
            PlanSnapshot expected = current.map(PlanSnapshot::of).orElse(null);
            SetupSnapshot setup = current.isEmpty() ? setupSnapshotOf(student, plan) : null;
            PlanCatalogue.Catalogue catalogue = planCatalogue.forNewPlan(student);
            PlanComposer.Placement placement =
                    PlanComposer.onPathOf(plan.getPathStartLevel(), PlanCodec.placement(plan), catalogue);
            PlanComposer.Candidates candidates = PlanComposer.candidates(requestedGoal, placement, catalogue);
            if (expected != null && PlanComposer.pathFinished(plan.getPathStartLevel(), catalogue, candidates)) {
                throw new ResponseStatusException(BAD_REQUEST, PATH_FINISHED);
            }
            return new ComposeInputs(user, expected, setup, requestedGoal, placement,
                    plan.getLevelCheckedAt(), candidates, today);
        });
        return planView(currentUser, compose(currentUser, inputs, request.language(), Change.EDIT_GOAL, submission));
    }

    /**
     * "Start my path": the setup's plan becomes the learner's plan and the setup is done. Starting again (a second
     * click) returns the plan; without a plan, or with one built more than a day ago, there is nothing to start.
     */
    public PlanResponses.Plan confirm(SecurityUserDetails currentUser, Long basePlanId) {
        Long started = transactions.writeReadCommitted(() -> {
            StudentProfile locked = lockStudent(currentUser);
            Long studentId = locked.getId();
            Optional<LearningPlan> draft = lockedDraft(studentId);
            if (draft.isEmpty()) {
                LearningPlan active = lockedActive(studentId).orElseThrow(LearningPlanService::noPlan);
                requireSamePlan(active, basePlanId);
                return active.getId();
            }
            requireSamePlan(draft.get(), basePlanId);
            Instant now = clock.now();
            LocalDate today = clock.dayAt(now);
            LocalDateTime serverNow = clock.serverTimeAt(now);
            LocalDate draftDeadline = draft.get().getDeadline();
            // Check expired goal date before the 24-hour draft lifetime so overnight expiry always surfaces the date reason.
            if (draftDeadline != null && !draftDeadline.isAfter(today)) {
                throw new ResponseStatusException(CONFLICT, "This plan's goal date has passed. Build it again.");
            }
            if (draft.get().getCreatedAt().isBefore(serverNow.minus(DRAFT_LIFETIME))) {
                throw new ResponseStatusException(CONFLICT, "This plan was built more than a day ago. Build it again.");
            }
            locked.setPlanSetupState(PlanSetupState.COMPLETED);
            planRepository.deactivateAll(studentId);
            // deactivateAll clears the persistence context. Reload the draft (still locked by this transaction) with a
            // current read: a plain read uses the snapshot taken before the account lock, which may predate the draft.
            LearningPlan plan = lockedDraft(studentId).orElseThrow();
            if (plan.getStartsOn().isBefore(today)) {
                rescheduleDraft(plan, today);
            }
            plan.setConfirmed(true);
            plan.setActive(true);
            return plan.getId();
        });
        return planView(currentUser, started);
    }

    /** Shift only the timing. Starting a draft keeps its steps, class choices and AI advice. */
    private void rescheduleDraft(LearningPlan plan, LocalDate today) {
        plan.setStartsOn(today);
        if (plan.getDeadline() == null) {
            return;
        }
        updateStepWeeks(plan);
        PlanComposer.Schedule schedule = PlanComposer.schedule(plan.getContentWeeks(),
                PlanComposer.weeksToDeadline(today, plan.getDeadline()), plan.getMilestoneWeek() != null);
        plan.setTotalWeeks(schedule.totalWeeks());
        plan.setMilestoneWeek(schedule.milestoneWeek());
    }

    private void updateStepWeeks(LearningPlan plan) {
        var steps = stepRepository.findByPlanIdOrderByPositionAsc(plan.getId());
        var units = planCatalogue.publishedUnits(plan.getStudent().getId());
        // Keep the original duration if a withdrawn unit's study time is no longer available.
        if (steps.stream().anyMatch(step -> step.getStepKind() == PlanStepKind.LEARN_UNIT
                && !units.containsKey(step.getRefId()))) {
            return;
        }
        var calendar = new PlanComposer.StudyCalendar(plan.getPace(), plan.getStartsOn(), plan.getDeadline());
        int startWeek = 1;
        for (LearningPlanStep step : steps) {
            if (step.getStepKind() == PlanStepKind.LEARN_UNIT) {
                var weeks = calendar.addUnit(units.get(step.getRefId()), step.isQuickReview());
                startWeek = weeks.from();
                step.setWeekTo(weeks.to());
            }
            // Classes start with the preceding unit and run until the end of the content.
            step.setWeekFrom(startWeek);
        }
        plan.setContentWeeks(calendar.contentWeeks());
        steps.stream().filter(step -> step.getStepKind() == PlanStepKind.CLASS)
                .forEach(step -> step.setWeekTo(plan.getContentWeeks()));
    }

    /**
     * "Pick this first" on the road map: the optional class the learner wants first (null for the plan's own order),
     * kept with the plan so that Home shows the same class (S3.19/S3.20) on any device. It applies to the plan on
     * screen: the learner's plan, or before one was started, the setup's plan.
     */
    public PlanResponses.Plan pickClass(SecurityUserDetails currentUser, PlanRequests.ClassPickRequest request,
            Long basePlanId) {
        Long picked = transactions.writeReadCommitted(() -> {
            Long studentId = lockStudent(currentUser).getId();
            LearningPlan plan = lockedActive(studentId)
                    .or(() -> lockedDraft(studentId))
                    .orElseThrow(LearningPlanService::noPlan);
            requireEditablePlan(plan, basePlanId, request.draftOnly());
            Long classId = request.classId();
            if (classId != null && !stepRepository.canPickClass(plan.getId(), studentId, classId)) {
                throw new ResponseStatusException(BAD_REQUEST, "Pick a class from your plan.");
            }
            plan.setPickedClassId(classId);
            return plan.getId();
        });
        return planView(currentUser, picked);
    }

    /**
     * A retaken level check. When the level or Beginner 1 quick-review eligibility changed, the plan is rebuilt for the
     * same goal (without its target date once that date has passed, see {@link PlanComposer.Goal#startingOn});
     * otherwise, and when no lesson is left to do from the new level on, only the level and the check's details are
     * updated and the path stays the same.
     */
    public PlanResponses.RetakeResult retake(SecurityUserDetails currentUser, PlanRequests.RetakeRequest request) {
        if (request.operationId() != null && request.basePlanId() == null) {
            throw new ResponseStatusException(BAD_REQUEST, "Identify the plan before retrying a level check.");
        }
        var submission = new Submission(request.operationId(), List.of("plan.retake", request));
        // A successful rebuild may have changed the start level. Recover it before validating the old token.
        var saved = completed(currentUser, submission);
        if (saved.isPresent()) {
            return retakeResult(currentUser, saved.get(), request.basePlanId());
        }

        record RetakeSnapshot(
                PlanSnapshot expected,
                PlanComposer.Placement placement,
                ComposeInputs rebuildInputs) {
        }
        Instant now = clock.now();
        LocalDateTime checkedAt = clock.serverTimeAt(now);
        LocalDate today = clock.dayAt(now);
        RetakeSnapshot snapshot = transactions.readOnly(() -> {
            User user = currentAccount.require(currentUser);
            StudentProfile student = accessService.requireStudent(currentUser);
            LearningPlan current = active(student).orElseThrow(LearningPlanService::noPlan);
            requireSamePlan(current, request.basePlanId());
            PlanSnapshot expected = PlanSnapshot.of(current);
            // The retake starts at the plan's level.
            LevelCheckService.Placement result = levelCheckService.evaluate(
                    student.getId(), current.getPlacedLevel(), request.answers(), request.runToken());
            PlanComposer.Placement placement = placementOf(current.getSelfLevel(), result);
            boolean samePlacement = placement.level() == current.getPlacedLevel()
                    && placement.reviewsUnitOne() == expected.placement().reviewsUnitOne();
            if (placement.answered() == 0 || samePlacement) {
                return new RetakeSnapshot(expected, placement, null);
            }
            PlanComposer.Goal effectiveGoal = PlanCodec.goal(current).startingOn(today);
            PlanCatalogue.Catalogue catalogue = planCatalogue.forNewPlan(student);
            PlanComposer.Candidates candidates = PlanComposer.candidates(effectiveGoal, placement, catalogue);
            // From the new level on there is no lesson to plan: the path the learner is on, or has finished, stays.
            if (candidates.units().isEmpty()) {
                return new RetakeSnapshot(expected, placement, null);
            }
            ComposeInputs rebuildInputs = new ComposeInputs(
                    user, expected, null, effectiveGoal, placement, checkedAt, candidates, today);
            return new RetakeSnapshot(expected, placement, rebuildInputs);
        });
        if (snapshot.placement().answered() == 0) {
            // No published question, so nothing was asked: the plan and its earlier check stay as they are, skills too.
            return retakeResult(currentUser, snapshot.expected().id(), snapshot.expected().id());
        }
        Long applied;
        if (snapshot.rebuildInputs() != null) {
            applied = compose(currentUser, snapshot.rebuildInputs(), request.language(), Change.RETAKE, submission);
        } else {
            applied = saveSubmission(currentUser, submission, locked -> {
                LearningPlan plan = lockUnchangedPlan(locked, snapshot.expected());
                applyPlacement(plan, snapshot.placement(), checkedAt);
                if (plan.getTargetLevel().compareTo(plan.getPlacedLevel()) < 0) {
                    plan.setTargetLevel(plan.getPlacedLevel());
                }
                return plan;
            });
        }
        return retakeResult(currentUser, applied, snapshot.expected().id());
    }

    // Reading

    /** The student's plan, or null without one. */
    @Transactional(readOnly = true)
    public PlanResponses.Plan current(SecurityUserDetails currentUser, boolean includeDraft) {
        StudentProfile student = accessService.requireStudent(currentUser);
        return active(student).or(() -> includeDraft ? draft(student) : Optional.empty())
                .map(plan -> assembler.plan(student, plan)).orElse(null);
    }

    @Transactional(readOnly = true)
    public PlanResponses.Overview overview(SecurityUserDetails currentUser) {
        StudentProfile student = accessService.requireStudent(currentUser);
        return new PlanResponses.Overview(active(student)
                .map(plan -> assembler.summary(student, plan, assembler.live(student, plan)))
                .orElse(null));
    }

    // Building

    private PlanResponses.Plan planView(SecurityUserDetails currentUser, Long id) {
        return readSavedPlan(currentUser, id, assembler::plan);
    }

    private PlanResponses.RetakeResult retakeResult(SecurityUserDetails currentUser, Long id, Long baseId) {
        return readSavedPlan(currentUser, id, (student, plan) ->
                new PlanResponses.RetakeResult(plan.getPlacedLevel(), !id.equals(baseId),
                        assembler.pathFinished(student, plan, assembler.live(student, plan))));
    }

    /** A concurrent discard, replacement or logout can follow the commit. Read the whole response in one snapshot. */
    private <T> T readSavedPlan(SecurityUserDetails currentUser, Long id, BiFunction<StudentProfile, LearningPlan, T> view) {
        return transactions.readOnly(() -> {
            currentAccount.require(currentUser);
            StudentProfile student = accessService.requireStudent(currentUser);
            LearningPlan plan = active(student).or(() -> draft(student)).filter(p -> id.equals(p.getId()))
                    .orElseThrow(LearningPlanService::planChanged);
            return view.apply(student, plan);
        });
    }

    private enum Change { BUILD, EDIT_GOAL, RETAKE }

    /** A receipt stores only the plan id. All three writes replay only while that version is still current. */
    private record Submission(UUID id, List<?> input) {
    }

    private Optional<Long> completed(SecurityUserDetails currentUser, Submission submission) {
        return receipts.completed(submission.id(), currentUser.getUserId(), submission.input(), Long.class);
    }

    /** Inputs read before calling SparkBot. Only a setup draft carries the setup state to verify before saving. */
    private record ComposeInputs(
            User user,
            PlanSnapshot expected,
            SetupSnapshot expectedSetup,
            PlanComposer.Goal goal,
            PlanComposer.Placement placement,
            LocalDateTime checkedAt,
            PlanComposer.Candidates candidates,
            LocalDate today) {
    }

    /**
     * Composes and saves a new version: a draft for the setup, else the learner's plan at once. The catalogue
     * and plan state were read before calling SparkBot outside a transaction. The save checks that the plan and any
     * setup being edited still match what was read before the call. A goal edit or retake keeps the class the
     * learner picked first, as the plan has it when the new version is saved.
     */
    private Long compose(
            SecurityUserDetails currentUser,
            ComposeInputs inputs,
            String requestedLanguage,
            Change change,
            Submission submission) {
        boolean callProvider = true;
        if (submission.id() != null) {
            var reservation = transactions.writeReadCommitted(() -> {
                currentAccount.lock(currentUser);
                return receipts.prepareExternal(submission.id(), currentUser.getUserId(), submission.input(), Long.class,
                        DRAFT_IN_PROGRESS, "This plan update is in progress. Please try again shortly.");
            });
            if (reservation.completed().isPresent()) {
                return reservation.completed().get();
            }
            callProvider = reservation.callProvider();
        }
        String language = LanguageCodes.forRequest(requestedLanguage, inputs.user().getPreferredLanguage());
        Optional<PlanComposer.AiDraft> aiDraft = callProvider ? planAdvisor.draft(
                inputs.user(), currentUser.getSessionId(), language, inputs.goal(), inputs.placement(),
                inputs.candidates(), inputs.today()) : Optional.empty();
        return saveSubmission(currentUser, submission, locked -> saveComposition(locked, inputs, change, aiDraft));
    }

    private Long saveSubmission(SecurityUserDetails currentUser, Submission submission,
            Function<StudentProfile, LearningPlan> save) {
        return transactions.writeReadCommitted(() -> {
            StudentProfile locked = lockStudent(currentUser);
            return receipts.run(submission.id(), currentUser.getUserId(), submission.input(), Long.class,
                    () -> save.apply(locked).getId());
        });
    }

    private LearningPlan saveComposition(StudentProfile locked, ComposeInputs inputs, Change change,
            Optional<PlanComposer.AiDraft> aiDraft) {
        LearningPlan current = lockUnchangedPlan(locked, inputs.expected());
        LearningPlan edited = inputs.expectedSetup() == null
                ? null : requireUnchangedSetup(locked, inputs.expectedSetup());
        Instant saveInstant = clock.now();
        LocalDate saveToday = clock.dayAt(saveInstant);
        PlanComposer.Goal effectiveGoal = inputs.goal();
        if (!saveToday.equals(inputs.today())) {
            if (change == Change.RETAKE) {
                effectiveGoal = effectiveGoal.startingOn(saveToday);
            } else {
                validateDeadline(effectiveGoal.deadline(), saveToday);
            }
        }
        PlanComposer.Composed composed = PlanComposer.compose(
                effectiveGoal, inputs.placement(), inputs.candidates(), aiDraft, saveToday);
        LearningPlan rebuilt = current != null ? current : edited;
        Long pick = change != Change.BUILD && rebuilt != null ? rebuilt.getPickedClassId() : null;
        LearningPlan plan = newVersion(locked, inputs.expectedSetup() != null, effectiveGoal, saveToday,
                clock.serverTimeAt(saveInstant));
        return save(plan, inputs.placement(), inputs.checkedAt(), composed, aiDraft, pick);
    }

    /**
     * A plan built earlier from a known SparkBot draft, for the demo data: composed by the same rules as of
     * {@code startsOn} and saved as started then.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void seed(
            StudentProfile student,
            PlanComposer.Goal seeded,
            PlanComposer.Placement placement,
            Optional<PlanComposer.AiDraft> draft,
            LocalDateTime builtAt) {
        // builtAt is server-local; a plan's days are platform days, like everywhere else in the plan.
        LocalDate startsOn = clock.dayOf(builtAt);
        PlanComposer.Goal goal = seeded.startingOn(startsOn);
        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, placement, planCatalogue.forNewPlan(student));
        PlanComposer.Composed composed = PlanComposer.compose(goal, placement, candidates, draft, startsOn);
        LearningPlan plan = newVersion(accessService.lockProfile(student), false, goal, startsOn, builtAt);
        save(plan, placement, placement.checked() ? builtAt : null, composed, draft, null);
    }

    /**
     * Caller holds the student row lock; public writes also hold and validate the account. Any earlier draft goes; a
     * draft leaves the learner's plan and setup state as they are, a plan replaces the active version.
     */
    private LearningPlan newVersion(StudentProfile student, boolean draft, PlanComposer.Goal goal,
            LocalDate startsOn, LocalDateTime builtAt) {
        Long studentId = student.getId();
        if (!draft) {
            // Update before the flushing bulk writes clear the persistence context so no second write-locked reload is needed.
            student.setPlanSetupState(PlanSetupState.COMPLETED);
        }
        deleteDrafts(studentId);
        int version = Math.incrementExact(planRepository.findLatestVersionForUpdate(studentId).orElse(0));
        if (!draft) {
            planRepository.deactivateAll(studentId);
        }
        LearningPlan plan = new LearningPlan();
        plan.setStudent(entityManager.getReference(StudentProfile.class, studentId));
        plan.setVersion(version);
        plan.setActive(!draft);
        plan.setConfirmed(!draft);
        plan.setStartsOn(startsOn);
        plan.setCreatedAt(builtAt);
        plan.setUpdatedAt(builtAt);
        plan.setReason(goal.reason());
        plan.setReasonText(goal.reasonText());
        plan.setGoalPicks(PlanCodec.names(goal.picks()));
        plan.setGoalText(goal.ownWords());
        plan.setDeadline(goal.deadline());
        plan.setPace(goal.pace());
        plan.setFocusSkills(PlanCodec.names(goal.focus()));
        return plan;
    }

    private LearningPlan save(LearningPlan plan, PlanComposer.Placement placement, LocalDateTime checkedAt,
            PlanComposer.Composed composed, Optional<PlanComposer.AiDraft> aiDraft, Long pickedClassId) {
        plan.setSelfLevel(placement.selfLevel());
        plan.setPathStartLevel(placement.pathStartLevel());
        applyPlacement(plan, placement, checkedAt);
        plan.setTargetLevel(composed.targetLevel());
        plan.setAiAssisted(aiDraft.isPresent());
        aiDraft.ifPresent(found -> {
            plan.setGoalTitle(found.goalTitle());
            plan.setGoalSummary(found.summary());
            plan.setWorkOn(PlanCodec.lines(found.workOn()));
            plan.setOutcomes(PlanCodec.lines(found.outcomes()));
            plan.setMilestoneText(composed.ambitious() ? found.milestone() : null);
        });
        plan.setMilestoneWeek(composed.milestoneWeek());
        plan.setTotalWeeks(composed.totalWeeks());
        plan.setContentWeeks(composed.contentWeeks());
        boolean pickStays = pickedClassId != null && composed.steps().stream()
                .anyMatch(step -> step.kind() == PlanStepKind.CLASS && pickedClassId.equals(step.refId()));
        plan.setPickedClassId(pickStays ? pickedClassId : null);
        LearningPlan saved = planRepository.save(plan);
        saveSteps(saved, composed.steps());
        return saved;
    }

    /** An in-place retake updates the assessment while preserving the original path and self-selection. */
    private static void applyPlacement(LearningPlan plan, PlanComposer.Placement placement, LocalDateTime checkedAt) {
        plan.setPlacedLevel(placement.level());
        plan.setHeadStart(placement.headStart());
        plan.setKnownSkills(PlanCodec.names(placement.knownSkills()));
        plan.setNewSkills(PlanCodec.names(placement.newSkills()));
        plan.setLevelCheckedAt(checkedAt);
        plan.setLevelCheckAnswered(placement.answered());
    }

    /** Removes the student's plans that were built but never started, with their steps. */
    private void deleteDrafts(Long studentId) {
        stepRepository.deleteDraftSteps(studentId);
        planRepository.deleteDrafts(studentId);
    }

    private void saveSteps(LearningPlan plan, List<PlanComposer.Step> steps) {
        int position = 1;
        for (PlanComposer.Step composed : steps) {
            LearningPlanStep step = new LearningPlanStep();
            step.setPlan(plan);
            step.setPosition(position++);
            step.setStepKind(composed.kind());
            step.setRefId(composed.refId());
            step.setTitle(TextUtils.safeTruncate(composed.title(), MAX_STEP_TITLE));
            step.setReason(composed.reason());
            step.setGoalPicks(PlanCodec.names(composed.goals()));
            step.setQuickReview(composed.quickReview());
            step.setWeekFrom(composed.weekFrom());
            step.setWeekTo(composed.weekTo());
            stepRepository.save(step);
        }
    }

    /**
     * The learner's plan as a request read it before its slow part (SparkBot's draft, or grading a retake): its id and
     * its level check, which a retake that keeps the level changes without making a new version.
     */
    private record PlanSnapshot(Long id, PlanComposer.Placement placement, LocalDateTime checkedAt) {
        static PlanSnapshot of(LearningPlan plan) {
            return new PlanSnapshot(plan.getId(), PlanCodec.placement(plan), plan.getLevelCheckedAt());
        }
    }

    /** A draft is replaced as a whole. Its id, setup state and committed skip revision identify what the learner was editing. */
    private record SetupSnapshot(PlanSetupState state, Long draftId, long skipRevision) {
    }

    private static SetupSnapshot setupSnapshotOf(StudentProfile student, LearningPlan draft) {
        return new SetupSnapshot(
                student.getPlanSetupState(), draft == null ? null : draft.getId(), student.getPlanSkipRevision());
    }

    private StudentProfile lockStudent(SecurityUserDetails currentUser) {
        // Account deletion holds User before clearing plans; never wait for AI while holding either row.
        currentAccount.lock(currentUser);
        return accessService.requireLockedStudent(currentUser);
    }

    /** Returns null only for the first setup, when there was and still is no active plan. */
    private LearningPlan lockUnchangedPlan(StudentProfile student, PlanSnapshot expected) {
        LearningPlan current = lockedActive(student.getId()).orElse(null);
        if (!Objects.equals(expected, current == null ? null : PlanSnapshot.of(current))) {
            throw planChanged();
        }
        return current;
    }

    /** Returns the setup's draft, null when there is none (and was none). */
    private LearningPlan requireUnchangedSetup(StudentProfile student, SetupSnapshot expected) {
        LearningPlan draft = lockedDraft(student.getId()).orElse(null);
        if (!expected.equals(setupSnapshotOf(student, draft))) {
            throw planChanged();
        }
        return draft;
    }

    private static void requireEditablePlan(LearningPlan plan, Long basePlanId, boolean draftOnly) {
        requireSamePlan(plan, basePlanId);
        if (draftOnly && plan.isConfirmed()) throw planChanged();
    }

    private static void requireSamePlan(LearningPlan plan, Long basePlanId) {
        if (basePlanId != null && !basePlanId.equals(plan.getId())) {
            throw planChanged();
        }
    }

    private static ResponseStatusException planChanged() {
        return new ResponseStatusException(CONFLICT,
                "Your learning plan changed while this request was running. Reload it and try again.");
    }

    private static ResponseStatusException noPlan() {
        return new ResponseStatusException(CONFLICT, "Build your learning plan first.");
    }

    // Inputs

    private PlanComposer.Goal goal(PlanRequests.GoalInput input, LocalDate today) {
        String reasonText = AiInputSanitizer.sanitize(input.reasonText(), MAX_REASON_TEXT);
        String ownWords = AiInputSanitizer.sanitize(input.goalText(), MAX_GOAL_TEXT);
        if (input.reason() == PlanReason.OTHER && reasonText == null && ownWords == null) {
            throw new ResponseStatusException(BAD_REQUEST, "Tell us your reason in your own words.");
        }
        LocalDate deadline = input.deadline();
        validateDeadline(deadline, today);
        return new PlanComposer.Goal(input.reason(), input.reason() == PlanReason.OTHER ? reasonText : null,
                input.goals(), ownWords, deadline, input.pace(), input.focus());
    }

    private static void validateDeadline(LocalDate deadline, LocalDate today) {
        // The calendar offers tomorrow up to two years from today.
        if (deadline != null
                && (!deadline.isAfter(today) || deadline.isAfter(today.plusDays(PlanComposer.MAX_GOAL_DAYS)))) {
            throw new ResponseStatusException(BAD_REQUEST, "Pick a date in the future, within 2 years.");
        }
    }

    private PlanComposer.Placement placement(Long studentId, PlanRequests.LevelCheckInput input) {
        if (input.skipped()) {
            MandarinLevel selected = input.selfLevel().selectedLevel();
            if (selected == null || !input.answers().isEmpty() || input.runToken() != null) {
                throw new ResponseStatusException(BAD_REQUEST, LevelCheckService.FINISH_FIRST_MESSAGE);
            }
            return new PlanComposer.Placement(input.selfLevel(), selected, List.of(), List.of(), 0, false);
        }
        if (input.selfLevel().selectedLevel() != null || input.answers().isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, LevelCheckService.FINISH_FIRST_MESSAGE);
        }
        return placementOf(input.selfLevel(),
                levelCheckService.evaluate(studentId, input.selfLevel().checkStart(), input.answers(), input.runToken()));
    }

    /** Where a finished (graded) level check placed the student. */
    private static PlanComposer.Placement placementOf(PlanSelfLevel selfLevel, LevelCheckService.Placement result) {
        return new PlanComposer.Placement(selfLevel, result.level(), result.knownSkills(),
                result.newSkills(), result.answeredCount(), true);
    }

    private Optional<LearningPlan> active(StudentProfile student) {
        return planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(student.getId());
    }

    private Optional<LearningPlan> draft(StudentProfile student) {
        return planRepository.findFirstByStudentIdAndConfirmedFalseOrderByVersionDesc(student.getId());
    }

    private Optional<LearningPlan> lockedActive(Long studentId) {
        return planRepository.findFirstLockedByStudentIdAndActiveTrueOrderByVersionDesc(studentId);
    }

    private Optional<LearningPlan> lockedDraft(Long studentId) {
        return planRepository.findFirstLockedByStudentIdAndConfirmedFalseOrderByVersionDesc(studentId);
    }
}
