package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.FORBIDDEN;

import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.dto.learn.HintPolicyDto;
import com.example.aichinese.entity.ServedHint;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.SystemSetting;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.HintMode;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.repository.ServedHintRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.PlatformSettingsService;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.account.CurrentAccount;

import lombok.RequiredArgsConstructor;

/**
 * Hints by level: how long a student is stuck before a hint is offered and how many a set may use. The admin edits one
 * rule per level on AI Settings ({@code student_hint_policy}); a student's level is the one their learning plan placed
 * them at, so beginners get fuller and earlier hints. A hint is one step (A5.05): how much it says follows the level,
 * not a setting. Level checks and AI Helper stories never have hints.
 */
@Service
@RequiredArgsConstructor
public class HintPolicyService {

    public static final String POLICY_KEY = "student_hint_policy";
    /** HSK 1: after 15 s, every question; HSK 2: 30 s, 3 a set; HSK 3: 45 s, 1 a set. */
    private static final List<HintPolicyDto.Level> DEFAULT_LEVELS = List.of(
            new HintPolicyDto.Level("HSK1", 15, 0),
            new HintPolicyDto.Level("HSK2", 30, 3),
            new HintPolicyDto.Level("HSK3", 45, 1));
    private static final List<String> TIERS = DEFAULT_LEVELS.stream().map(HintPolicyDto.Level::tier).toList();
    /**
     * How far down an item's ladder ({@link HintBuilder}) a level's one hint reaches (A5.05 "What a hint gives"): HSK 1
     * rules out an answer and gives the clue; HSK 2 and HSK 3 get the first nudge only.
     */
    private static final Map<String, Integer> HINT_DEPTH = Map.of("HSK1", 2, "HSK2", 1, "HSK3", 1);

    private final SystemSettingRepository settingRepository;
    private final LearningPlanRepository planRepository;
    private final ServedHintRepository servedHintRepository;
    private final HintRunSigner runSigner;
    private final AuditLogService auditLogService;
    private final StudentLearningAccessService accessService;
    private final CurrentAccount currentAccount;
    private final LearnClock clock;

    /** Default setting row seeded at startup so concurrent admin updates always lock an existing row cleanly. */
    public static SystemSetting defaultSetting() {
        return SystemSetting.of(POLICY_KEY, encode(DEFAULT_LEVELS));
    }

    // Admin

    @Transactional(readOnly = true)
    public HintPolicyDto.Response policy() {
        return response(levels());
    }

    private static HintPolicyDto.Response response(List<HintPolicyDto.Level> levels) {
        return new HintPolicyDto.Response(levels, SecureTokens.sha256Hex(encode(levels)));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public HintPolicyDto.Response update(SecurityUserDetails currentUser, HintPolicyDto.UpdateRequest request,
            String expectedRevision) {
        List<HintPolicyDto.Level> ordered = request.levels().stream()
                .sorted(Comparator.comparing(HintPolicyDto.Level::tier)).toList();
        if (!ordered.stream().map(HintPolicyDto.Level::tier).toList().equals(TIERS)) {
            throw new ResponseStatusException(BAD_REQUEST, "Add one rule for each level: HSK 1, HSK 2 and HSK 3.");
        }
        User admin = currentAccount.lock(currentUser);
        List<SystemSetting> locked = settingRepository.findLockedBySettingKeyInOrderBySettingKeyAsc(List.of(POLICY_KEY));
        SystemSetting setting = locked.isEmpty() ? null : locked.getFirst();
        HintPolicyDto.Response current = response(setting == null ? DEFAULT_LEVELS : decode(setting.getSettingValue()));
        if (current.levels().equals(ordered)) {
            return current;
        }
        PlatformSettingsService.requireCurrentRevision(expectedRevision, current.revision());
        String encoded = encode(ordered);
        if (setting == null) {
            settingRepository.save(SystemSetting.of(POLICY_KEY, encoded));
        } else {
            setting.setSettingValue(encoded);
        }
        auditLogService.record(admin, PlatformSettingsService.SETTINGS_UPDATED_ACTION,
                PlatformSettingsService.TARGET_SYSTEM_SETTING, null,
                "Admin updated the hint rules for students.");
        return response(ordered);
    }

    // Students

    @Transactional(readOnly = true)
    public HintDto.Settings settings(SecurityUserDetails currentUser) {
        return settings(accessService.requireStudent(currentUser));
    }

    private HintDto.Settings settings(StudentProfile student) {
        HintPolicyDto.Level level = levelOf(student);
        return new HintDto.Settings(student.getHintMode(), level.tier(), level.delaySeconds(), level.perSet());
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public HintDto.Settings changeMode(SecurityUserDetails currentUser, HintMode mode) {
        StudentProfile managed = accessService.requireLockedStudent(currentUser);
        managed.setHintMode(mode);
        return settings(managed);
    }

    /** HSK 3 and above share the highest configured hint tier. */
    private HintPolicyDto.Level levelOf(StudentProfile student) {
        MandarinLevel placed = planRepository.findActivePlacement(student)
                .orElse(MandarinLevel.NEW_TO_MANDARIN);
        String tier = switch (placed) {
            case NEW_TO_MANDARIN, BEGINNER_1 -> "HSK1";
            case BEGINNER_2 -> "HSK2";
            case ELEMENTARY, INTERMEDIATE -> "HSK3";
        };
        return levels().stream().filter(level -> level.tier().equals(tier)).findFirst().orElseThrow();
    }

    /** Refuses a hint when the student turned hints off. */
    public void requireHintsOn(StudentProfile student) {
        if (student.getHintMode() == HintMode.OFF) {
            throw new ResponseStatusException(FORBIDDEN, FriendlyErrorMessageResolver.HINTS_DISABLED);
        }
    }

    /**
     * A run of questions as the server started it: when its copy of the questions was read, and the signature a hint
     * request sends back with it ({@link #startRun}). In a request either may be missing or forged; a hint checks them.
     */
    public record Run(LocalDateTime startedAt, String signature) {
        @Override
        public String toString() {
            return "Run[startedAt=" + startedAt + "]";
        }
    }

    /**
     * Starts a run of the questions {@code scope} names ({@code PRACTICE#LISTENING#3#}, {@code LESSON#12#},
     * {@code MISTAKES#}). The player returns the start time and its signed run token with each hint request.
     */
    public Run startRun(StudentProfile student, String scope) {
        LocalDateTime startedAt = clock.serverNow();
        return new Run(startedAt, runSigner.sign(student.getId(), scope, startedAt));
    }

    /** Read mutable questions and hint usage only after acquiring the same lock as answers and reviews. */
    @Transactional(propagation = Propagation.MANDATORY)
    StudentProfile lockForHint(SecurityUserDetails currentUser) {
        StudentProfile locked = accessService.requireLockedStudent(currentUser);
        requireHintsOn(locked);
        return locked;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    HintDto.Step questionHint(StudentProfile locked, String scope, HintDto.QuestionRequest request, GradableItem question) {
        Run run = new Run(request.runStartedAt(), request.runSignature());
        return serveInRun(locked, scope, scope + request.questionId(), run, HintBuilder.ladder(question), false, null);
    }

    /** A Matching board has one hint for one pair. Other types follow the learner's per-set limit. */
    @Transactional(propagation = Propagation.MANDATORY)
    HintDto.Step practiceHint(StudentProfile locked, String scope, HintDto.Request request, PracticeType type,
            List<HintDto.Step> ladder, LocalDateTime lastAnswer) {
        Run run = new Run(request.runStartedAt(), request.runSignature());
        return serveInRun(locked, scope, scope + request.itemKey(), run, ladder, type == PracticeType.MATCHING, lastAnswer);
    }

    /**
     * Each signed run counts distinct hinted items. A retry after a checked answer needs a fresh hint record
     * for confidence scoring, but uses the same slot. Callers hold the profile lock in a READ_COMMITTED transaction.
     */
    private HintDto.Step serveInRun(StudentProfile locked, String scope, String itemRef, Run run,
            List<HintDto.Step> ladder, boolean matching, LocalDateTime lastAnswer) {
        String runId = runSigner.requireId(locked.getId(), scope, run.startedAt(), run.signature());
        int limit = 1;
        int depth = 1;
        if (!matching) {
            HintPolicyDto.Level level = levelOf(locked);
            limit = level.perSet();
            depth = HINT_DEPTH.get(level.tier());
        }
        var usage = servedHintRepository.usageForRun(locked.getId(), runId, likePrefix(scope), itemRef);
        if (limit > 0 && usage.items() >= limit && usage.lastHintForItem() == null) {
            throw matching ? noFurtherHint() : new ResponseStatusException(BAD_REQUEST, "There are no hints left in this set.");
        }
        HintDto.Step given = HintBuilder.single(ladder, depth);
        if (given == null) {
            throw noFurtherHint();
        }
        // Opening the same hint again before the next answer records nothing new.
        if (usage.lastHintForItem() == null || (lastAnswer != null && !usage.lastHintForItem().isAfter(lastAnswer))) {
            record(locked, itemRef, runId, lastAnswer);
        }
        return given;
    }

    private static String likePrefix(String scope) {
        return scope.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }

    static ResponseStatusException noFurtherHint() {
        return new ResponseStatusException(BAD_REQUEST, "There is no further hint for this item.");
    }

    /** The hint counts for the item's next answer, so its time comes after the last one even on the same clock tick. */
    private void record(StudentProfile student, String itemRef, String runId, LocalDateTime lastAnswer) {
        LocalDateTime now = clock.serverNow();
        if (lastAnswer != null && !now.isAfter(lastAnswer)) {
            now = lastAnswer.plus(1, ChronoUnit.MICROS);
        }
        ServedHint served = new ServedHint();
        served.setStudent(student);
        served.setItemRef(itemRef);
        served.setRunId(runId);
        served.setCreatedAt(now);
        served.setUpdatedAt(now);
        servedHintRepository.save(served);
    }

    // Storage

    private List<HintPolicyDto.Level> levels() {
        return settingRepository.findValueByKey(POLICY_KEY)
                .map(HintPolicyService::decode)
                .orElse(DEFAULT_LEVELS);
    }

    /** "HSK1:15:0;HSK2:30:3;HSK3:45:1". */
    private static String encode(List<HintPolicyDto.Level> levels) {
        return levels.stream()
                .map(level -> level.tier() + ":" + level.delaySeconds() + ":" + level.perSet())
                .collect(Collectors.joining(";"));
    }

    /** A stored rule, as {@link #encode} wrote it: one entry per level, in level order. */
    private static List<HintPolicyDto.Level> decode(String value) {
        return Arrays.stream(value.split(";"))
                .map(part -> part.split(":"))
                .map(fields -> new HintPolicyDto.Level(
                        fields[0], Integer.parseInt(fields[1]), Integer.parseInt(fields[2])))
                .toList();
    }
}
