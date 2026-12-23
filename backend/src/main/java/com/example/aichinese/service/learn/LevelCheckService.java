package com.example.aichinese.service.learn;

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
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.LevelCheckOptionRepository;
import com.example.aichinese.repository.LevelCheckQuestionRepository;
import com.example.aichinese.repository.LevelCheckRunCountRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.learn.LevelCheckRunSigner.RunState;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * The adaptive level check that places a new student. A database receipt counts each submitted step once across
 * retries. Its questions and answers are carried by a server-signed {@code runToken} ({@link LevelCheckRunSigner}) that
 * binds the learner, starting level, issued questions and submitted answers. It asks one question per skill, in the order of {@link LevelCheckSkill}. The
 * questions are ranked across four HSK bands. It stops when every skill was asked (8 questions), or from the third
 * answer on when the level is already clear. Answers are checked by the system, never by AI, and earn no XP.
 */
@Service
@RequiredArgsConstructor
public class LevelCheckService {

    private static final int EARLY_STOP_AFTER = 3;
    private static final int TOP_TIER = LevelCheckLevel.values().length * 3 - 1;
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
        Long studentId = accessService.requireStudent(currentUser).getId();
        MandarinLevel startLevel = normalizedStartLevel(request.startLevel());
        List<LevelCheckNextRequest.Answer> answers = request.answers();
        RunState state = startOrVerify(studentId, startLevel, request);
        var bank = questionRepository.findCandidatesAndIssued(answeredIds(answers), state.nextQuestionId());
        List<Graded> grades = new ArrayList<>(state.grades());
        LevelCheckNextResponse.Feedback feedback = null;
        if (!answers.isEmpty()) {
            var answer = answers.getLast();
            var question = bank.stream().filter(q -> q.getId().equals(state.nextQuestionId())).findFirst()
                    .orElseThrow(LevelCheckService::restart);
            Issued issued = issue(question);
            if (!issued.signature().equals(state.questionSignature())) {
                throw restart();
            }
            LevelCheckOption chosen = issued.options().stream().filter(o -> o.getId().equals(answer.optionId()))
                    .findFirst().orElse(null);
            if (answer.audioFailed() && (answer.optionId() != null || !isAnsweredByEar(question))) {
                throw restart();
            }
            boolean correct = chosen != null && chosen.isCorrect();
            Graded grade = new Graded(answer, question.getSkill(), question.getMandarinLevel(), correct);
            grades.add(grade);
            countAnswerOnce(state.runId(), grades.size(), question.getId(), grade);
            feedback = feedback(chosen, issued.right(), answer.optionId() == null);
        }

        // Already graded questions retain their original skill, even after an edit or withdrawal.
        var available = EnumSet.noneOf(LevelCheckSkill.class);
        grades.forEach(g -> available.add(g.skill()));
        bank.forEach(q -> available.add(q.getSkill()));
        int maxQuestions = available.size();
        if (maxQuestions < EARLY_STOP_AFTER) {
            return new LevelCheckNextResponse(feedback, null, true, null, grades.size(), maxQuestions, null);
        }
        boolean done = grades.size() >= maxQuestions || levelIsClear(grades);
        Issued next = done ? null : issue(pick(bank, grades, startLevel).orElseThrow());
        String token = runSigner.sign(studentId, startLevel, state.runId(), grades,
                done ? null : next.view().id(), done ? null : next.signature());
        return new LevelCheckNextResponse(feedback, done ? null : next.view(), done,
                done ? placement(grades, startLevel).toResult() : null, grades.size(), maxQuestions, token);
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

    private static ResponseStatusException restart() {
        return new ResponseStatusException(BAD_REQUEST, "Start the level check again.");
    }

    /** Recompute the result from the same server-signed marks shown to the learner. No live answer keys are reread. */
    @Transactional(readOnly = true)
    public Placement evaluate(
            Long studentId,
            MandarinLevel startLevel,
            List<LevelCheckNextRequest.Answer> answers,
            String runToken) {
        MandarinLevel normalized = normalizedStartLevel(startLevel);
        // A legacy empty-bank retake is a no-op. Initial setup always requires an explicit level or a real check.
        if (answers.isEmpty() && runToken == null && !questionRepository.existsByPublishStatus(PublishStatus.PUBLISHED)) {
            return placement(List.of(), normalized);
        }
        if (answers.isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "Finish the level check first.");
        }
        RunState state = runSigner.verify(studentId, normalized, runToken);
        if (!state.done() || state.grades().size() < EARLY_STOP_AFTER) {
            throw new ResponseStatusException(BAD_REQUEST, "Finish the level check first.");
        }
        if (!answers.equals(state.answered())) {
            throw new ResponseStatusException(BAD_REQUEST, "This question is not part of the level check.");
        }
        return placement(state.grades(), normalized);
    }

    private static void validateNextStepAnswers(
            List<LevelCheckNextRequest.Answer> answers, RunState state) {
        List<LevelCheckNextRequest.Answer> previous = state.answered();
        Long expectedNext = state.nextQuestionId();
        if (expectedNext != null
                && answers.size() == previous.size() + 1
                && answers.subList(0, previous.size()).equals(previous)
                && expectedNext.equals(answers.getLast().questionId())) {
            return;
        }
        if (answeredIds(answers).size() != answers.size()) {
            throw new ResponseStatusException(BAD_REQUEST, "Answer each level-check skill only once.");
        }
        throw new ResponseStatusException(BAD_REQUEST, "This question is not part of the level check.");
    }

    /** Only its audio asks the question, as QuestionStage shows it. */
    private static boolean isAnsweredByEar(LevelCheckQuestion question) {
        return TextUtils.trimToNull(question.getAudioText()) != null && TextUtils.trimToNull(question.getHanzi()) == null;
    }

    private void countAnswerOnce(String runId, int stepNumber, Long questionId, Graded grade) {
        // Keep the counter and its durable receipt in the same transaction, including across workers and restarts.
        runCounts.touchRunCount(runId);
        if (runCounts.advanceRunCount(runId, stepNumber) == 1 && grade.counted()) {
            questionRepository.countAnswer(questionId, grade.correct() ? 1 : 0);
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
                .orElseThrow(LevelCheckService::restart);
        var view = toQuestion(question, options);
        return new Issued(view, options, right, runSigner.questionSignature(view, question.getMandarinLevel(), right.getId()));
    }

    private static MandarinLevel normalizedStartLevel(MandarinLevel picked) {
        return picked == null ? MandarinLevel.BEGINNER_1 : picked;
    }

    // Rules

    private static int startTier(MandarinLevel picked) {
        return picked == MandarinLevel.NEW_TO_MANDARIN ? 0 : (picked.hsk() - 1) * 3 + 1;
    }

    private static int tierOf(LevelCheckQuestion question) {
        return (question.getMandarinLevel().placement().hsk() - 1) * 3 + question.getDifficulty().ordinal();
    }

    /** The answers that say something about the student. */
    private static List<Graded> counted(List<Graded> graded) {
        return graded.stream().filter(Graded::counted).toList();
    }

    static boolean levelIsClear(List<Graded> all) {
        List<Graded> graded = counted(all);
        if (graded.size() < EARLY_STOP_AFTER) return false;
        if (graded.stream().noneMatch(Graded::correct)) {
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
    private static boolean qualifies(List<Graded> graded, LevelCheckLevel band) {
        Set<LevelCheckSkill> passed = EnumSet.noneOf(LevelCheckSkill.class);
        int missed = 0;
        for (Graded grade : graded) {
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
     * The result of a finished check. A finished check without answers had no published question to ask: the student
     * stays at the level it started from (Beginner 1 by default, as {@link #startTier}).
     */
    static Placement placement(List<Graded> all, MandarinLevel startLevel) {
        List<Graded> graded = counted(all);
        if (graded.isEmpty()) {
            return new Placement(startLevel, List.of(), List.of(), 0);
        }

        Set<LevelCheckSkill> known = EnumSet.noneOf(LevelCheckSkill.class);
        Set<LevelCheckSkill> fresh = EnumSet.noneOf(LevelCheckSkill.class);
        for (Graded entry : graded) {
            (entry.correct() ? known : fresh).add(entry.skill());
        }
        fresh.removeAll(known);
        MandarinLevel level = qualifies(graded, LevelCheckLevel.INTERMEDIATE) ? MandarinLevel.INTERMEDIATE
                : qualifies(graded, LevelCheckLevel.ELEMENTARY) ? MandarinLevel.ELEMENTARY
                : qualifies(graded, LevelCheckLevel.BEGINNER_2) ? MandarinLevel.BEGINNER_2
                : known.size() >= 2 ? MandarinLevel.BEGINNER_1
                : MandarinLevel.NEW_TO_MANDARIN;
        return new Placement(level, List.copyOf(known), List.copyOf(fresh), graded.size());
    }

    /**
     * A question of the next skill not asked yet: the one nearest to the target tier (the lower one on a tie, then the
     * least answered, then the oldest). Skills without a published question are passed over.
     */
    static Optional<LevelCheckQuestion> pick(
            List<LevelCheckQuestion> bank, List<Graded> graded, MandarinLevel startLevel) {
        int tier = startTier(startLevel);
        boolean rising = true;
        Set<LevelCheckSkill> asked = EnumSet.noneOf(LevelCheckSkill.class);
        for (Graded grade : graded) {
            asked.add(grade.skill());
            if (!grade.counted()) {
                // Keep going as before it: a run without a miss still has to reach two skills of the top band.
                if (rising) tier = stepUp(tier);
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
        return Math.min(TOP_TIER, tier + (tier % 3 == 0 ? 2 : 1));
    }

    /** Formats feedback for the latest graded answer after the whole sequence has been validated and counted once. */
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

    record Graded(LevelCheckNextRequest.Answer answer, LevelCheckSkill skill, LevelCheckLevel level, boolean correct) {
        boolean counted() {
            return !answer.audioFailed();
        }
    }
}
