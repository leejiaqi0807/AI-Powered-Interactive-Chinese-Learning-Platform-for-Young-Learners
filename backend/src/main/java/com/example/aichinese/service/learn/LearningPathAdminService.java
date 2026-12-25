package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.learn.AdminLearningPathResponse;
import com.example.aichinese.dto.learn.LevelCheckQuestionDto;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnQuestion;
import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.LevelCheckOption;
import com.example.aichinese.entity.LevelCheckQuestion;
import com.example.aichinese.entity.base.BaseEntity;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.LearnLessonRepository;
import com.example.aichinese.repository.LearnQuestionRepository;
import com.example.aichinese.repository.LearnUnitRepository;
import com.example.aichinese.repository.LevelCheckOptionRepository;
import com.example.aichinese.repository.LevelCheckQuestionRepository;
import com.example.aichinese.repository.projection.IdCountProjection;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.OrderedRows;
import com.example.aichinese.service.RewardRules;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * The admin Learning path page: the units of the platform's own path (publish or unpublish a unit; students never see
 * a draft unit) and the level check question bank. What learners can notice is audited: a unit or question published
 * or unpublished, and an edit of a published question; a draft question being written is not. Publishing a unit tells
 * the learners whose next lesson it changes ("New in Learn").
 */
@Service
@RequiredArgsConstructor
public class LearningPathAdminService {

    private static final String UNIT_TARGET = "LEARN_UNIT";
    private static final String QUESTION_TARGET = "LEVEL_CHECK_QUESTION";
    private static final String QUESTION_PUBLISH = "LEVEL_CHECK_QUESTION_PUBLISH";
    private static final String QUESTION_UNPUBLISH = "LEVEL_CHECK_QUESTION_UNPUBLISH";
    private static final String QUESTION_UPDATE = "LEVEL_CHECK_QUESTION_UPDATE";

    private final LearnUnitRepository unitRepository;
    private final LearnLessonRepository lessonRepository;
    private final LearnQuestionRepository questionRepository;
    private final LearnLessonCompletionRepository completionRepository;
    private final LevelCheckQuestionRepository levelCheckQuestionRepository;
    private final LevelCheckOptionRepository levelCheckOptionRepository;
    private final AuditLogService auditLogService;
    private final LearnerNotifications learnerNotifications;
    private final OperationReceipts receipts;

    // Units

    @Transactional(readOnly = true)
    public AdminLearningPathResponse overview() {
        List<LearnUnit> units = unitRepository.findAllByOrderByPositionAsc();
        // One grouped query for every unit: its lessons and, among them, its bonus chests.
        Map<Long, LearnLessonRepository.UnitLessonCounts> lessonCounts = lessonRepository.countLessonsPerUnit().stream()
                .collect(Collectors.toMap(LearnLessonRepository.UnitLessonCounts::getId, Function.identity()));
        Map<Long, Long> started = completionRepository.countStudentsPerUnit().stream()
                .collect(Collectors.toMap(IdCountProjection::getId, IdCountProjection::getTotal));

        // The query counts every stop but a checkpoint; a bonus chest is not a lesson either (as on the student path).
        Map<Integer, List<AdminLearningPathResponse.UnitRow>> byLevel = new LinkedHashMap<>();
        for (LearnUnit unit : units) {
            LearnLessonRepository.UnitLessonCounts counts = lessonCounts.get(unit.getId());
            byLevel.computeIfAbsent(unit.getPathLevel(), level -> new ArrayList<>())
                    .add(toRow(unit,
                            counts == null ? 0 : (int) (counts.getTotal() - counts.getBonus()),
                            counts == null ? 0 : (int) counts.getBonus(),
                            started.getOrDefault(unit.getId(), 0L)));
        }
        List<AdminLearningPathResponse.Level> levels = new ArrayList<>();
        byLevel.forEach((level, rows) ->
                levels.add(new AdminLearningPathResponse.Level(level, rows.getFirst().hskLevel(), rows)));
        return new AdminLearningPathResponse(units.size(), levels);
    }

    @Transactional(readOnly = true)
    public AdminLearningPathResponse.UnitDetail unit(Long unitId) {
        return toDetail(requireUnit(unitRepository.findById(unitId)));
    }

    /** Puts a unit on the path, which the learners it holds up are told, or takes it off, which takes their notice back. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminLearningPathResponse.UnitDetail setUnitStatus(SecurityUserDetails admin, Long unitId, PublishStatus target,
            Instant expectedUpdatedAt) {
        LearnUnit unit = requireUnit(unitRepository.findLockedById(unitId));
        requireUnchanged(unit, expectedUpdatedAt);
        boolean publish = target == PublishStatus.PUBLISHED;
        if (unit.getPublishStatus() == target) {
            throw new ResponseStatusException(BAD_REQUEST,
                    publish ? "This unit is already published." : "This unit is already a draft.");
        }
        unit.setPublishStatus(target);
        unitRepository.flush();
        auditLogService.record(admin, publish ? "LEARN_UNIT_PUBLISH" : "LEARN_UNIT_UNPUBLISH",
                new AuditTarget(UNIT_TARGET, unit.getId(), unit.getTitle()),
                "Admin " + (publish ? "published" : "unpublished") + " Learn unit " + unit.getPosition()
                        + " \"" + unit.getTitle() + "\".");
        if (publish) {
            learnerNotifications.newLearnUnit(unit);
        } else {
            learnerNotifications.learnUnitWithdrawn(unitId);
        }
        return toDetail(unit);
    }

    // Level check questions

    /** {@code keyword} is looked for in what a question asks and in its Chinese; {@code status} narrows the list. */
    @Transactional(readOnly = true)
    public PageResponse<LevelCheckQuestionDto.Row> questions(String keyword, PublishStatus status, int page, int size) {
        String search = TextUtils.lowerCaseOrNull(keyword);
        return PageResponse.from(PaginationUtils.readPage(PaginationUtils.pageRequest(page, size),
                request -> levelCheckQuestionRepository.findAdminQuestions(search, status, request)),
                LearningPathAdminService::toQuestionRow);
    }

    @Transactional(readOnly = true)
    public LevelCheckQuestionDto.Detail question(Long id) {
        return toQuestionDetail(requireQuestion(levelCheckQuestionRepository.findById(id)));
    }

    /** A new question; one saved as a draft is not audited until it is published. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LevelCheckQuestionDto.Detail createQuestion(SecurityUserDetails admin, LevelCheckQuestionDto.Request request,
            UUID operationId) {
        return receipts.runWithReference(operationId, admin.getUserId(), List.of("levelCheckQuestion.create", request),
                Long.class, () -> addQuestion(admin, request), LevelCheckQuestionDto.Detail::id, this::question);
    }

    private LevelCheckQuestionDto.Detail addQuestion(SecurityUserDetails admin, LevelCheckQuestionDto.Request request) {
        validateRequest(request);
        LevelCheckQuestion saved = write(new LevelCheckQuestion(), request, List.of());
        if (saved.getPublishStatus() == PublishStatus.PUBLISHED) {
            auditQuestion(admin, QUESTION_PUBLISH, saved, "Admin added a level check question as published.");
        }
        return toQuestionDetail(saved, request);
    }

    /**
     * Saves the question with the status the form gives. Audited when learners can notice it: an edit of a published
     * question, or a change of status; an edit of a draft is not.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LevelCheckQuestionDto.Detail updateQuestion(
            SecurityUserDetails admin, Long id, LevelCheckQuestionDto.Request request, String expectedRevision) {
        LevelCheckQuestion question = requireQuestion(levelCheckQuestionRepository.findLockedById(id));
        validateRequest(request);
        var options = levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(id);
        var current = editableFields(question, options, question.getPublishStatus());
        if (current.equals(request)) {
            return toQuestionDetail(question, current);
        }
        if (expectedRevision != null && !receipts.fingerprint(current).equals(expectedRevision)) {
            throw new ResponseStatusException(CONFLICT, "This question changed. Reopen it before saving your edits.");
        }
        PublishStatus before = question.getPublishStatus();
        LevelCheckQuestion saved = write(question, request, options);
        PublishStatus after = saved.getPublishStatus();
        if (before != after) {
            boolean published = after == PublishStatus.PUBLISHED;
            auditQuestion(admin, published ? QUESTION_PUBLISH : QUESTION_UNPUBLISH, saved,
                    published ? "Admin edited and published a level check question."
                            : "Admin edited a level check question and made it a draft again.");
        } else if (after == PublishStatus.PUBLISHED) {
            auditQuestion(admin, QUESTION_UPDATE, saved, "Admin edited a published level check question.");
        }
        return toQuestionDetail(saved, request);
    }

    /** Check the stored draft against the same rules as an edit published directly from the form. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LevelCheckQuestionDto.Detail publishQuestion(SecurityUserDetails admin, Long id, Instant expectedUpdatedAt) {
        LevelCheckQuestion question = requireQuestion(levelCheckQuestionRepository.findLockedById(id));
        requireUnchanged(question, expectedUpdatedAt);
        if (question.getPublishStatus() == PublishStatus.PUBLISHED) {
            throw new ResponseStatusException(BAD_REQUEST, "This question is already published.");
        }
        var options = levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(id);
        var published = editableFields(question, options, PublishStatus.PUBLISHED);
        validateRequest(published);
        question.setPublishStatus(PublishStatus.PUBLISHED);
        levelCheckQuestionRepository.flush();
        auditQuestion(admin, QUESTION_PUBLISH, question, "Admin published a level check question.");
        return toQuestionDetail(question, published);
    }

    /**
     * Back to a draft (the Undo of Publish): new learners are not asked it any more. A question that is a draft already
     * stays as it is.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LevelCheckQuestionDto.Detail unpublishQuestion(SecurityUserDetails admin, Long id, Instant expectedUpdatedAt) {
        LevelCheckQuestion question = requireQuestion(levelCheckQuestionRepository.findLockedById(id));
        requireUnchanged(question, expectedUpdatedAt);
        if (question.getPublishStatus() == PublishStatus.PUBLISHED) {
            question.setPublishStatus(PublishStatus.DRAFT);
            levelCheckQuestionRepository.flush();
            auditQuestion(admin, QUESTION_UNPUBLISH, question, "Admin unpublished a level check question.");
        }
        return toQuestionDetail(question);
    }

    private static void requireUnchanged(BaseEntity content, Instant expectedUpdatedAt) {
        if (expectedUpdatedAt != null && !content.matchesUpdateTime(expectedUpdatedAt)) {
            throw new ResponseStatusException(CONFLICT, "This content has changed. Review it before trying again.");
        }
    }

    /** Many questions ask the same ("Listen and choose"), so an entry also names the Chinese the question is about. */
    private void auditQuestion(SecurityUserDetails admin, String action, LevelCheckQuestion question, String description) {
        String prompt = question.getPrompt();
        String chinese = question.getHanzi() == null ? question.getAudioText() : question.getHanzi();
        String label = chinese == null || prompt.contains(chinese) ? prompt : prompt + " · " + chinese;
        auditLogService.record(admin, action, new AuditTarget(QUESTION_TARGET, question.getId(), label), description);
    }

    private static void validateRequest(LevelCheckQuestionDto.Request request) {
        if (TextUtils.normalizeAnswerText(request.prompt()).isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "Question is required.");
        }
        validateOptions(request.options());
        if (request.status() == PublishStatus.PUBLISHED && request.skill() == LevelCheckSkill.LISTENING
                && TextUtils.normalizeAnswerText(request.audioText()).isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "Every listening question needs the Chinese that is read aloud.");
        }
    }

    private LevelCheckQuestion write(LevelCheckQuestion question, LevelCheckQuestionDto.Request request,
            List<LevelCheckOption> existing) {
        request.applyTo(question);
        // A change confined to the answer rows also invalidates a pending Publish. Answer counts use bulk SQL.
        if (question.getId() != null) {
            question.touch();
        }
        LevelCheckQuestion saved = levelCheckQuestionRepository.saveAndFlush(question);
        // A student part-way through the level check keeps the answers already given when a question is corrected.
        OrderedRows.writeByPosition(existing, request.options(), LevelCheckOption::new, levelCheckOptionRepository,
                (option, position, data) -> data.applyTo(option, saved, position));
        return saved;
    }

    private static void validateOptions(List<LevelCheckQuestionDto.Option> options) {
        if (options.size() < 2 || options.size() > 6) {
            throw new ResponseStatusException(BAD_REQUEST, "A question needs 2 to 6 answers.");
        }
        if (options.stream().filter(LevelCheckQuestionDto.Option::correct).count() != 1) {
            throw new ResponseStatusException(BAD_REQUEST, "Tick exactly one right answer.");
        }
        Set<String> labels = new HashSet<>();
        for (LevelCheckQuestionDto.Option option : options) {
            String label = TextUtils.optionLabelKey(option.text());
            if (label.isEmpty()) {
                throw new ResponseStatusException(BAD_REQUEST, "Every answer needs text.");
            }
            if (!labels.add(label)) {
                throw new ResponseStatusException(BAD_REQUEST, "The answers of a question must all be different.");
            }
        }
    }

    private static LearnUnit requireUnit(Optional<LearnUnit> unit) {
        return unit.orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "This unit is not on the learning path."));
    }

    private static LevelCheckQuestion requireQuestion(Optional<LevelCheckQuestion> question) {
        return question.orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Level check question not found."));
    }

    private AdminLearningPathResponse.UnitDetail toDetail(LearnUnit unit) {
        List<LearnLesson> lessons = lessonRepository.findByUnitIdOrderByPositionAsc(unit.getId());
        int lessonCount = (int) lessons.stream().filter(lesson -> lesson.getLessonKind().countsAsLesson()).count();
        int bonusCount = (int) lessons.stream().filter(lesson -> lesson.getLessonKind() == LearnLessonKind.BONUS).count();
        return new AdminLearningPathResponse.UnitDetail(
                toRow(unit, lessonCount, bonusCount, completionRepository.countStudentsInUnit(unit.getId())),
                lessons.stream()
                        .map(lesson -> new AdminLearningPathResponse.StopRow(
                                lesson.getId(),
                                lesson.getTitle(),
                                lesson.getLessonKind(),
                                minutes(unit, lesson),
                                lesson.getXpReward()))
                        .toList());
    }

    /** As learners are told. The questions of this unit count while it is a draft too: publishing it brings them. */
    private int minutes(LearnUnit unit, LearnLesson stop) {
        if (stop.getLessonKind() != LearnLessonKind.CHECKPOINT) {
            return stop.getMinutes();
        }
        return LearnPathService.checkpointMinutes((int) questionRepository
                .findByLessonIdOrderByPositionAscIdAsc(stop.getId()).stream().map(LearnQuestion::getSourceUnit)
                .filter(source -> source == null || source.getId().equals(unit.getId())
                        || source.getPublishStatus() == PublishStatus.PUBLISHED)
                .count());
    }

    private static AdminLearningPathResponse.UnitRow toRow(
            LearnUnit unit, int lessonCount, int bonusCount, long studentsStarted) {
        return new AdminLearningPathResponse.UnitRow(
                unit.getId(),
                unit.getPosition(),
                unit.getTitle(),
                unit.getTitleZh(),
                unit.getHskLevel(),
                lessonCount,
                bonusCount,
                studentsStarted,
                unit.getPublishStatus(), unit.getUpdatedAt());
    }

    private static LevelCheckQuestionDto.Row toQuestionRow(LevelCheckQuestion question) {
        return new LevelCheckQuestionDto.Row(
                question.getId(),
                question.getPrompt(),
                question.getHanzi(),
                question.getAudioText(),
                question.getSkill(),
                question.getDifficulty(),
                question.getMandarinLevel(),
                question.getPublishStatus(), question.getUpdatedAt());
    }

    private LevelCheckQuestionDto.Detail toQuestionDetail(LevelCheckQuestion question) {
        var options = levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(question.getId());
        return toQuestionDetail(question, editableFields(question, options, question.getPublishStatus()));
    }

    private static LevelCheckQuestionDto.Request editableFields(
            LevelCheckQuestion question, List<LevelCheckOption> rows, PublishStatus status) {
        var options = rows.stream()
                .map(option -> new LevelCheckQuestionDto.Option(
                        option.getOptionText(), option.isCorrect(), option.getExplanation()))
                .toList();
        return new LevelCheckQuestionDto.Request(question.getPrompt(), question.getHanzi(), question.getPinyin(),
                question.getAudioText(), question.getSkill(), question.getDifficulty(), question.getMandarinLevel(), status, options);
    }

    private LevelCheckQuestionDto.Detail toQuestionDetail(LevelCheckQuestion question, LevelCheckQuestionDto.Request fields) {
        int answered = question.getAnsweredCount();
        return new LevelCheckQuestionDto.Detail(question.getId(), fields.prompt(), fields.hanzi(), fields.pinyin(),
                fields.audioText(), fields.skill(), fields.difficulty(), fields.level(), fields.status(),
                question.getUpdatedAt(), answered,
                answered == 0 ? null : RewardRules.accuracyPercent(question.getCorrectCount(), answered),
                fields.options(), receipts.fingerprint(fields));
    }
}
