package com.example.aichinese.service.learn;

import static com.example.aichinese.service.learn.LevelCheckRunSigner.restart;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.learn.LevelCheckNextRequest;
import com.example.aichinese.dto.learn.LevelCheckNextResponse;
import com.example.aichinese.entity.LevelCheckOption;
import com.example.aichinese.entity.LevelCheckQuestion;
import com.example.aichinese.entity.enums.LevelCheckDifficulty;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.LevelCheckOptionRepository;
import com.example.aichinese.repository.LevelCheckQuestionRepository;
import com.example.aichinese.repository.LevelCheckRunCountRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.learn.LevelCheckRunSigner.Grade;
import com.example.aichinese.service.learn.LevelCheckRunSigner.RunState;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * The adaptive level check that places a new student. A database receipt counts each submitted step once across
 * retries. Its questions and answers are carried by a server-signed {@code runToken} ({@link LevelCheckRunSigner}) that
 * binds the learner, starting level, issued questions and submitted answers. It asks one question per skill, in the
 * order of {@link LevelCheckSkill}. It stops when every available skill was asked (up to 8 questions), or from the third
 * answer on when the level is already clear. Answers are checked by the system, never by AI, and earn no XP.
 */
@Service
@RequiredArgsConstructor
public class LevelCheckService {

    public static final String FINISH_FIRST_MESSAGE = "Finish the level check first.";
    private static final String UNEXPECTED_QUESTION_MESSAGE = "This question is not part of the level check.";

    private static final int EARLY_STOP_AFTER = 3;
    /** Each band has a tier for every difficulty. Tier 0 holds the easy questions of Beginner 1. */
    private static final int TIERS_PER_BAND = LevelCheckDifficulty.values().length;
    private static final int TOP_TIER = LevelCheckLevel.values().length * TIERS_PER_BAND - 1;
    /** A run's step count is kept a little longer than its tokens stay valid ({@link LevelCheckRunSigner#RUN_TTL}). */
    private static final Duration RUN_COUNT_RETENTION = LevelCheckRunSigner.RUN_TTL.plusMinutes(2);

    private final LevelCheckQuestionRepository questionRepository;
    private final LevelCheckOptionRepository optionRepository;
    private final StudentLearningAccessService accessService;
    private final LevelCheckRunSigner runSigner;
    private final LevelCheckRunCountRepository runCounts;

    /**
     * Internal evaluation outcome of a finished level check, carrying both the wire-level summary and the server-only
     * answered count used by {@code LearningPlanService}.
     */
    public record Placement(
            MandarinLevel level,
            List<LevelCheckSkill> knownSkills,
            List<LevelCheckSkill> newSkills,
            int answeredCount) {

        public LevelCheckNextResponse.Result toResult() {
            return new LevelCheckNextResponse.Result(level, newSkills);
        }
    }

    @Transactional
    public LevelCheckNextResponse next(SecurityUserDetails currentUser, LevelCheckNextRequest request) {
        Long studentId = accessService.requireStudentForSubmission(currentUser, null).getId();
        MandarinLevel startLevel = request.startLevel() == null ? MandarinLevel.BEGINNER_1 : request.startLevel();
        List<LevelCheckNextRequest.Answer> answers = request.answers();
        RunState state = startOrVerify(studentId, startLevel, request);
        var bank = questionRepository.findCandidatesAndIssued(answeredIds(answers), state.nextQuestionId());
        List<Grade> grades = new ArrayList<>(state.grades());
        LevelCheckNextResponse.Feedback feedback = null;
        if (!answers.isEmpty()) {
            var answer = answers.getLast();
            var question = bank.stream().filter(q -> q.getId().equals(state.nextQuestionId())).findFirst()
                    .orElseThrow(LevelCheckRunSigner::restart);
            Issued issued = issue(question);
            if (!issued.signature().equals(state.questionSignature())) {
                throw restart();
            }
            LevelCheckOption chosen = issued.options().stream().filter(o -> o.getId().equals(answer.optionId()))
                    .findFirst().orElse(null);
            if (answer.audioFailed() && (answer.optionId() != null || !isAnsweredByEar(question))) {
                throw restart();
            }
            feedback = feedback(chosen, issued.right(), answer.optionId() == null);
            Grade grade = new Grade(answer, question.getSkill(), question.getMandarinLevel(), feedback.correct());
            grades.add(grade);
            countAnswerOnce(state.runId(), grades.size(), grade);
        }

        // Already graded questions retain their original skill, even after an edit or withdrawal.
        var available = EnumSet.noneOf(LevelCheckSkill.class);
        grades.forEach(g -> available.add(g.skill()));
        bank.forEach(q -> available.add(q.getSkill()));
        int maxQuestions = available.size();
        if (maxQuestions < EARLY_STOP_AFTER) {
            return new LevelCheckNextResponse(feedback, null, true, null, grades.size(), maxQuestions, null);
        }
        if (grades.size() >= maxQuestions || levelIsClear(grades)) {
            var result = placement(grades, startLevel).toResult();
            String token = runSigner.sign(studentId, startLevel, state.runId(), grades, null, null);
            return new LevelCheckNextResponse(feedback, null, true, result, grades.size(), maxQuestions, token);
        }
        Issued next = issue(pick(bank, grades, startLevel).orElseThrow());
        String token = runSigner.sign(studentId, startLevel, state.runId(), grades, next.view().id(), next.signature());
        return new LevelCheckNextResponse(feedback, next.view(), false, null, grades.size(), maxQuestions, token);
    }

    private RunState startOrVerify(Long studentId, MandarinLevel startLevel, LevelCheckNextRequest request) {
        if (request.answers().isEmpty()) {
            runCounts.deleteExpiredRunCounts(RUN_COUNT_RETENTION.toSeconds());
            return new RunState(UUID.randomUUID().toString(), List.of(), null, null);
        }
        RunState state = runSigner.verify(studentId, startLevel, request.runToken());
        if (state.done()) {
            throw new ResponseStatusException(BAD_REQUEST, "The level check is already complete.");
        }
        validateNextStepAnswers(request.answers(), state);
        return state;
    }

    /** Recompute the result from the same server-signed marks shown to the learner. No live answer keys are reread. */
    @Transactional(readOnly = true)
    public Placement evaluate(
            Long studentId,
            MandarinLevel startLevel,
            List<LevelCheckNextRequest.Answer> answers,
            String runToken) {
        // A legacy empty-bank retake is a no-op. Initial setup always requires an explicit level or a real check.
        if (answers.isEmpty() && runToken == null && !questionRepository.existsByPublishStatus(PublishStatus.PUBLISHED)) {
            return placement(List.of(), startLevel);
        }
        if (answers.isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, FINISH_FIRST_MESSAGE);
        }
        RunState state = runSigner.verify(studentId, startLevel, runToken);
        if (!state.done() || state.grades().size() < EARLY_STOP_AFTER) {
            throw new ResponseStatusException(BAD_REQUEST, FINISH_FIRST_MESSAGE);
        }
        if (!answers.equals(state.answered())) {
            throw new ResponseStatusException(BAD_REQUEST, UNEXPECTED_QUESTION_MESSAGE);
        }
        return placement(state.grades(), startLevel);
    }

    private static void validateNextStepAnswers(
            List<LevelCheckNextRequest.Answer> answers, RunState state) {
        List<LevelCheckNextRequest.Answer> previous = state.answered();
        if (answers.size() == previous.size() + 1
                && answers.subList(0, previous.size()).equals(previous)
                && state.nextQuestionId().equals(answers.getLast().questionId())) {
            return;
        }
        if (answeredIds(answers).size() != answers.size()) {
            throw new ResponseStatusException(BAD_REQUEST, "Answer each level-check skill only once.");
        }
        throw new ResponseStatusException(BAD_REQUEST, UNEXPECTED_QUESTION_MESSAGE);
    }

    /** Only its audio asks the question, as QuestionStage shows it. */
    private static boolean isAnsweredByEar(LevelCheckQuestion question) {
        return !TextUtils.isBlankOrSpaces(question.getAudioText()) && TextUtils.isBlankOrSpaces(question.getHanzi());
    }

    private void countAnswerOnce(String runId, int stepNumber, Grade grade) {
        // Keep the counter and its durable receipt in the same transaction, including across workers and restarts.
        runCounts.touchRunCount(runId);
        if (runCounts.advanceRunCount(runId, stepNumber) == 1 && grade.counted()) {
            questionRepository.countAnswer(grade.answer().questionId(), grade.correct() ? 1 : 0);
        }
    }

    private static Set<Long> answeredIds(List<LevelCheckNextRequest.Answer> answers) {
        return answers.stream().map(LevelCheckNextRequest.Answer::questionId).collect(Collectors.toSet());
    }

    private record Issued(LevelCheckNextResponse.Question view, List<LevelCheckOption> options,
            LevelCheckOption right, String signature) {
    }

    private Issued issue(LevelCheckQuestion question) {
        var options = optionRepository.findByQuestionIdOrderByPositionAscIdAsc(question.getId());
        LevelCheckOption right = options.stream().filter(LevelCheckOption::isCorrect).findFirst()
                .orElseThrow(LevelCheckRunSigner::restart);
        var view = toQuestion(question, options);
        return new Issued(view, options, right, runSigner.questionSignature(view, question.getMandarinLevel(), right.getId()));
    }

    // Rules

    private static int startTier(MandarinLevel picked) {
        return picked == MandarinLevel.NEW_TO_MANDARIN ? 0 : (picked.hsk() - 1) * TIERS_PER_BAND + 1;
    }

    private static int tierOf(LevelCheckQuestion question) {
        return question.getMandarinLevel().ordinal() * TIERS_PER_BAND + question.getDifficulty().ordinal();
    }

    /** The answers that say something about the student. */
    private static List<Grade> counted(List<Grade> graded) {
        return graded.stream().filter(Grade::counted).toList();
    }

    static boolean levelIsClear(List<Grade> all) {
        List<Grade> graded = counted(all);
        if (graded.size() < EARLY_STOP_AFTER) {
            return false;
        }
        if (graded.stream().noneMatch(Grade::correct)) {
            // A difficult retake must reach the foundation questions before assigning Pre-HSK.
            return graded.stream().filter(g -> g.level() == LevelCheckLevel.BEGINNER_1).count() >= 2;
        }
        return graded.subList(graded.size() - EARLY_STOP_AFTER, graded.size()).stream()
                .allMatch(g -> g.correct() && g.level() == LevelCheckLevel.INTERMEDIATE)
                && qualifies(graded, LevelCheckLevel.INTERMEDIATE);
    }

    /**
     * Evidence for a band: correct here or higher. Evidence against: missed here or lower.
     * Require two skills and at least 60% positive evidence. Ignoring easier successes and harder
     * misses avoids downgrading someone just because an earlier success led to a harder question.
     */
    private static boolean qualifies(List<Grade> graded, LevelCheckLevel band) {
        Set<LevelCheckSkill> passed = EnumSet.noneOf(LevelCheckSkill.class);
        int missed = 0;
        for (Grade grade : graded) {
            LevelCheckLevel level = grade.level();
            if (grade.correct() && level.compareTo(band) >= 0) {
                passed.add(grade.skill());
            } else if (!grade.correct() && level.compareTo(band) <= 0) {
                missed++;
            }
        }
        return passed.size() >= 2 && passed.size() * 2 >= missed * 3;
    }

    /**
     * The result of a finished check. When no answer counts (nothing was asked, or no audio played) the student stays at
     * the level the check started from.
     */
    static Placement placement(List<Grade> all, MandarinLevel startLevel) {
        List<Grade> graded = counted(all);
        if (graded.isEmpty()) {
            return new Placement(startLevel, List.of(), List.of(), 0);
        }

        Set<LevelCheckSkill> known = EnumSet.noneOf(LevelCheckSkill.class);
        Set<LevelCheckSkill> fresh = EnumSet.noneOf(LevelCheckSkill.class);
        for (Grade entry : graded) {
            (entry.correct() ? known : fresh).add(entry.skill());
        }
        return new Placement(placementLevel(graded, known.size()), List.copyOf(known), List.copyOf(fresh), graded.size());
    }

    private static MandarinLevel placementLevel(List<Grade> graded, int knownSkills) {
        for (var band : List.of(LevelCheckLevel.INTERMEDIATE, LevelCheckLevel.ELEMENTARY, LevelCheckLevel.BEGINNER_2)) {
            if (qualifies(graded, band)) {
                return band.placement();
            }
        }
        return knownSkills >= 2 ? MandarinLevel.BEGINNER_1 : MandarinLevel.NEW_TO_MANDARIN;
    }

    /**
     * A question of the next skill not asked yet: the one nearest to the target tier (the lower one on a tie, then the
     * least answered, then the oldest). Skills without a published question are passed over.
     */
    static Optional<LevelCheckQuestion> pick(
            List<LevelCheckQuestion> bank, List<Grade> graded, MandarinLevel startLevel) {
        int tier = startTier(startLevel);
        boolean rising = true;
        Set<LevelCheckSkill> asked = EnumSet.noneOf(LevelCheckSkill.class);
        for (Grade grade : graded) {
            asked.add(grade.skill());
            if (!grade.counted()) {
                // Keep going as before it: a run without a miss still has to reach two skills of the top band.
                if (rising) {
                    tier = stepUp(tier);
                }
                continue;
            }
            rising = grade.correct();
            // Probe twice per band on a strong run. A miss steps down to check the preceding band.
            if (grade.correct()) {
                tier = stepUp(tier);
            } else {
                tier = Math.max(0, tier - 2);
            }
        }
        int target = tier;
        return bank.stream()
                .filter(question -> question.getPublishStatus() == PublishStatus.PUBLISHED && !asked.contains(question.getSkill()))
                .min(Comparator.comparing(LevelCheckQuestion::getSkill)
                        .thenComparingInt((LevelCheckQuestion question) -> Math.abs(tierOf(question) - target))
                        .thenComparingInt(LevelCheckService::tierOf)
                        .thenComparingInt(LevelCheckQuestion::getAnsweredCount)
                        .thenComparing(LevelCheckQuestion::getId));
    }

    private static int stepUp(int tier) {
        return Math.min(TOP_TIER, tier + (tier % TIERS_PER_BAND == 0 ? 2 : 1));
    }

    /** Marks the latest answer, with the right option's text and why it is right (or why the chosen one is not). */
    private static LevelCheckNextResponse.Feedback feedback(
            LevelCheckOption chosen, LevelCheckOption right, boolean skipped) {
        boolean correct = chosen != null && chosen.isCorrect();
        String explanation = !correct && chosen != null && chosen.getExplanation() != null
                ? chosen.getExplanation() : right.getExplanation();
        return new LevelCheckNextResponse.Feedback(
                correct, skipped, TextUtils.stripFormSpaces(right.getOptionText()), explanation);
    }

    private static LevelCheckNextResponse.Question toQuestion(LevelCheckQuestion question, List<LevelCheckOption> options) {
        return new LevelCheckNextResponse.Question(
                question.getId(),
                question.getPrompt(),
                question.getHanzi(),
                question.getPinyin(),
                question.getAudioText(),
                question.getSkill(),
                options.stream()
                        .map(option -> new LevelCheckNextResponse.Option(
                                option.getId(), TextUtils.stripFormSpaces(option.getOptionText())))
                        .toList());
    }
}
