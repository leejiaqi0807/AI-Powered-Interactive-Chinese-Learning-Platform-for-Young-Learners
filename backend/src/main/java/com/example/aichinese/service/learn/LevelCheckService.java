package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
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
        String runId = startOrVerify(studentId, startLevel, request);
        Set<Long> ids = answeredIds(answers);
        // A withdrawn question still contributes its skill if this run already answered it.
        List<LevelCheckQuestion> bank = questionRepository.findCandidatesAndAnswered(ids);
        int maxQuestions = (int) bank.stream().map(LevelCheckQuestion::getSkill).distinct().count();
        List<Graded> graded = answers.isEmpty() ? List.of() : loadAndGrade(answers, ids, bank);
        LevelCheckNextResponse.Feedback feedback = null;
        if (!graded.isEmpty()) {
            Graded last = graded.getLast();
            countAnswerOnce(runId, graded.size(), last.question().getId(), last.correct());
            feedback = feedback(last);
        }

        boolean done = graded.size() >= maxQuestions || levelIsClear(graded);
        Optional<LevelCheckQuestion> next = done ? Optional.empty() : pick(bank, graded, startLevel);
        String token = runSigner.sign(studentId, startLevel, runId, answers, next.map(LevelCheckQuestion::getId).orElse(null), done);
        return new LevelCheckNextResponse(feedback, next.map(this::toQuestion).orElse(null), done,
                done ? placement(graded, startLevel).toResult() : null, graded.size(), maxQuestions, token);
    }

    private String startOrVerify(Long studentId, MandarinLevel startLevel, LevelCheckNextRequest request) {
        if (request.answers().isEmpty()) {
            runCounts.deleteExpiredRunCounts(RUN_COUNT_RETENTION.toSeconds());
            return UUID.randomUUID().toString();
        }
        LevelCheckRunSigner.RunState state = runSigner.verify(studentId, startLevel, request.runToken());
        if (state.done()) {
            throw new ResponseStatusException(BAD_REQUEST, "The level check is already complete.");
        }
        validateNextStepAnswers(request.answers(), state);
        return state.runId();
    }

    /**
     * The placement of a finished check, graded again from the answers and verified against the learner's signed run
     * token (the learning plan saves it, so the level is always the system's, never the client's). Statistics are not
     * counted twice. {@code startLevel} is where the check started; it places the student only when no question is
     * published, so nothing could be asked.
     */
    @Transactional(readOnly = true)
    public Placement evaluate(
            Long studentId,
            MandarinLevel startLevel,
            List<LevelCheckNextRequest.Answer> answers,
            String runToken) {
        MandarinLevel normalized = normalizedStartLevel(startLevel);
        if (answers.isEmpty()) {
            if (questionRepository.existsByPublishStatus(PublishStatus.PUBLISHED)) {
                throw new ResponseStatusException(BAD_REQUEST, "Finish the level check first.");
            }
            if (runToken != null) {
                LevelCheckRunSigner.RunState state = runSigner.verify(studentId, normalized, runToken);
                if (!state.done() || !state.answered().isEmpty()) {
                    throw new ResponseStatusException(BAD_REQUEST, "Finish the level check first.");
                }
            }
            return placement(List.of(), normalized);
        }

        LevelCheckRunSigner.RunState state = runSigner.verify(studentId, normalized, runToken);
        if (!state.done()) {
            throw new ResponseStatusException(BAD_REQUEST, "Finish the level check first.");
        }
        if (!answers.equals(state.answered())) {
            throw new ResponseStatusException(BAD_REQUEST, "This question is not part of the level check.");
        }
        Set<Long> answeredIds = answeredIds(answers);
        return placement(loadAndGrade(answers, answeredIds, questionRepository.findAllById(answeredIds)), normalized);
    }

    private static void validateNextStepAnswers(
            List<LevelCheckNextRequest.Answer> answers, LevelCheckRunSigner.RunState state) {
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

    private void countAnswerOnce(String runId, int stepNumber, Long questionId, boolean correct) {
        // Keep the counter and its durable receipt in the same transaction, including across workers and restarts.
        runCounts.touchRunCount(runId);
        if (runCounts.advanceRunCount(runId, stepNumber) == 1) {
            questionRepository.countAnswer(questionId, correct ? 1 : 0);
        }
    }

    private static Set<Long> answeredIds(List<LevelCheckNextRequest.Answer> answers) {
        return answers.stream().map(LevelCheckNextRequest.Answer::questionId).collect(Collectors.toSet());
    }

    private List<Graded> loadAndGrade(
            List<LevelCheckNextRequest.Answer> answers,
            Set<Long> answeredIds,
            List<LevelCheckQuestion> bank) {
        Map<Long, LevelCheckQuestion> questions = bank.stream()
                .collect(Collectors.toMap(LevelCheckQuestion::getId, question -> question));
        if (!questions.keySet().containsAll(answeredIds)) {
            throw new ResponseStatusException(BAD_REQUEST, "This question is not part of the level check.");
        }
        Map<Long, List<LevelCheckOption>> options = optionRepository.findByQuestionIds(answeredIds).stream()
                .collect(Collectors.groupingBy(option -> option.getQuestion().getId()));
        List<Graded> graded = new ArrayList<>(answers.size());
        for (LevelCheckNextRequest.Answer answer : answers) {
            LevelCheckQuestion question = questions.get(answer.questionId());
            List<LevelCheckOption> choices = options.getOrDefault(question.getId(), List.of());
            LevelCheckOption right = null;
            LevelCheckOption chosen = null;
            for (LevelCheckOption option : choices) {
                if (right == null && option.isCorrect()) {
                    right = option;
                }
                if (option.getId().equals(answer.optionId())) {
                    chosen = option;
                }
            }
            graded.add(new Graded(question, answer.optionId() == null, chosen, right));
        }
        return graded;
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

    static boolean levelIsClear(List<Graded> graded) {
        if (graded.size() < EARLY_STOP_AFTER) return false;
        if (graded.stream().noneMatch(Graded::correct)) {
            // A difficult retake must reach the foundation questions before assigning Pre-HSK.
            return graded.stream().filter(g -> g.question().getMandarinLevel() == LevelCheckLevel.BEGINNER_1).count() >= 2;
        }
        return graded.subList(graded.size() - EARLY_STOP_AFTER, graded.size()).stream()
                .allMatch(g -> g.correct() && g.question().getMandarinLevel() == LevelCheckLevel.INTERMEDIATE)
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
            LevelCheckLevel level = grade.question().getMandarinLevel();
            if (grade.correct() && level.compareTo(band) >= 0) {
                passed.add(grade.question().getSkill());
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
    static Placement placement(List<Graded> graded, MandarinLevel startLevel) {
        if (graded.isEmpty()) {
            return new Placement(startLevel, List.of(), List.of(), 0);
        }

        Set<LevelCheckSkill> known = EnumSet.noneOf(LevelCheckSkill.class);
        Set<LevelCheckSkill> fresh = EnumSet.noneOf(LevelCheckSkill.class);
        for (Graded entry : graded) {
            (entry.correct() ? known : fresh).add(entry.question().getSkill());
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
     * oldest). Skills without a published question are passed over.
     */
    static Optional<LevelCheckQuestion> pick(
            List<LevelCheckQuestion> bank, List<Graded> graded, MandarinLevel startLevel) {
        int tier = startTier(startLevel);
        Set<LevelCheckSkill> asked = EnumSet.noneOf(LevelCheckSkill.class);
        for (Graded grade : graded) {
            asked.add(grade.question().getSkill());
            // Probe twice per band on a strong run. A miss steps down to check the preceding band.
            if (grade.correct()) {
                tier = Math.min(TOP_TIER, tier + (tier % 3 == 0 ? 2 : 1));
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
                        .thenComparing(LevelCheckQuestion::getId));
    }

    /** Formats feedback for the latest graded answer after the whole sequence has been validated and counted once. */
    private static LevelCheckNextResponse.Feedback feedback(Graded last) {
        LevelCheckOption chosen = last.chosen();
        LevelCheckOption right = last.right();
        String explanation = !last.correct() && chosen != null && chosen.getExplanation() != null
                ? chosen.getExplanation()
                : right == null ? null : right.getExplanation();
        return new LevelCheckNextResponse.Feedback(
                last.correct(),
                last.skipped(),
                right == null ? null : TextUtils.stripFormSpaces(right.getOptionText()),
                explanation);
    }

    private LevelCheckNextResponse.Question toQuestion(LevelCheckQuestion question) {
        return new LevelCheckNextResponse.Question(
                question.getId(),
                question.getPrompt(),
                question.getHanzi(),
                question.getPinyin(),
                question.getAudioText(),
                question.getSkill(),
                optionRepository.findByQuestionIdOrderByPositionAscIdAsc(question.getId()).stream()
                        .map(option -> new LevelCheckNextResponse.Option(
                                option.getId(), TextUtils.stripFormSpaces(option.getOptionText())))
                        .toList());
    }

    record Graded(LevelCheckQuestion question, boolean skipped, LevelCheckOption chosen, LevelCheckOption right) {
        boolean correct() {
            return chosen != null && right != null && chosen.getId().equals(right.getId());
        }
    }
}
