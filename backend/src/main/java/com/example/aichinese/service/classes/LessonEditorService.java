package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.classes.AdminClassResponses;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.dto.classes.QuizQuestionRequest;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.LessonKeyPhrase;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.UploadedFile;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.enums.ClassActivityType;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.RecordedVideoSourceType;
import com.example.aichinese.repository.LessonKeyPhraseRepository;
import com.example.aichinese.repository.RecordedLessonVideoRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.ContentSafetyService;
import com.example.aichinese.service.FileStorageService;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.OrderedRows;
import com.example.aichinese.service.StoredFileDownload;
import com.example.aichinese.service.TransactionRunner;
import com.example.aichinese.service.learn.LearnerNotifications;

import lombok.RequiredArgsConstructor;

/**
 * The admin lesson editor: details and key phrases, the video, the practice activities and the quiz of a class lesson,
 * publishing, archiving and restoring it. A lesson is published only when it is complete: a video, key phrases, the 3
 * activities and a quiz of exactly 5 questions, none of them an unchecked AI draft ({@link LessonEditorAssembler}).
 * Edits of a published lesson go to its working copy (see {@link LessonRevisionService}): learners keep the published
 * lesson until the changes are published, and the changes can be discarded. Ids the editor sent while the lesson had no
 * working copy are mapped to the copies the first change creates. Every write runs on the class's lock
 * ({@link ClassAuthoringAccess}).
 */
@Service
@RequiredArgsConstructor
public class LessonEditorService {

    private static final String LESSON_ARCHIVED = "Restore the lesson before you edit it.";

    private final ClassAuthoringAccess access;
    private final ClassContentSupport content;
    private final LessonRevisionService revisions;
    private final LessonRevisionDiff revisionDiff;
    private final LessonEditorAssembler assembler;
    private final LessonActivityEditor activityEditor;
    private final LessonQuizEditor quizEditor;
    private final LessonKeyPhraseRepository keyPhraseRepository;
    private final RecordedLessonVideoRepository videoRepository;
    private final FileStorageService fileStorageService;
    private final ContentSafetyService safety;
    private final LearnerNotifications learnerNotifications;
    private final TransactionRunner transactions;
    private final OperationReceipts receipts;

    /** The version shown in the editor, which can still be the live lesson until the first valid change. */
    private record EditTarget(Lesson lesson, CoursePackage coursePackage, Lesson version) {
        boolean needsWorkingCopy() {
            return version == lesson && lesson.getContentStatus() == ContentStatus.PUBLISHED;
        }
    }

    private ClassAuthoringAccess.LockedLesson lockLessonForAuthoring(Long lessonId, Instant expectedUpdatedAt) {
        ClassAuthoringAccess.LockedLesson locked = access.lockLesson(lessonId);
        ClassAuthoringAccess.requireNotArchived(locked.coursePackage());
        ClassAuthoringAccess.requireUnchanged(locked.lesson(), expectedUpdatedAt);
        return locked;
    }

    private static void requireLessonEditable(Lesson lesson) {
        if (lesson.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(CONFLICT, LESSON_ARCHIVED);
        }
    }

    private Lesson loadEditableLesson(Long lessonId) {
        Lesson lesson = access.requireLesson(lessonId);
        ClassAuthoringAccess.requireNotArchived(lesson.getModule().getCoursePackage());
        requireLessonEditable(lesson);
        return lesson;
    }

    private EditTarget editTarget(Long lessonId, Instant expectedUpdatedAt) {
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        Lesson lesson = locked.lesson();
        requireLessonEditable(lesson);
        return new EditTarget(lesson, locked.coursePackage(), content.revisionOf(lesson).orElse(lesson));
    }

    /** Called after validation, while the enclosing class is still locked. */
    private EditTarget prepareWrite(EditTarget target) {
        return target.needsWorkingCopy()
                ? new EditTarget(target.lesson(), target.coursePackage(), revisions.createRevision(target.lesson()))
                : target;
    }

    @Transactional(readOnly = true)
    public AdminClassResponses.LessonEditor editor(Long lessonId) {
        Lesson lesson = access.requireLesson(lessonId);
        return assembler.view(lesson.getModule().getCoursePackage(), lesson);
    }

    /** A matching title and duration cannot identify an upload from another tab. */
    @Transactional(readOnly = true)
    public AdminClassResponses.LessonEditor editor(SecurityUserDetails admin, Long lessonId, UUID operationId) {
        var latest = editor(lessonId);
        if (operationId != null) {
            var upload = receipts.completed(operationId, admin.getUserId(), videoIntent(lessonId), Long.class);
            if (latest.video() == null || upload.filter(latest.video().sourceVideoId()::equals).isEmpty()) {
                throw ClassAuthoringAccess.contentChanged();
            }
        }
        return latest;
    }

    private static List<?> videoIntent(Long lessonId) {
        return List.of("lesson.video.upload", lessonId);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor saveContent(
            SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt, ClassRequests.LessonContent request) {
        User admin = access.lockAdmin(currentUser);
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        Lesson lesson = editable.lesson();
        LearningModule targetUnit = resolveMoveTarget(editable.coursePackage(), lesson, request.unitId());
        String safeTitle = safety.requireSafeText(request.title(), 200, "Lesson title is required.");
        List<LessonResponses.KeyPhrase> safePhrases = request.keyPhrases().stream().map(this::validateKeyPhrase).toList();

        boolean phrasesChanged = !content.keyPhraseViews(editable.version().getId()).equals(safePhrases);
        if (!phrasesChanged && safeTitle.equals(editable.version().getTitle())) {
            if (targetUnit != null) {
                moveLesson(admin, editable, targetUnit);
                access.recordLessonChange(editable.coursePackage(), lesson);
            }
            return editorView(editable);
        }

        EditTarget target = prepareWrite(editable);
        Lesson working = target.version();
        working.setTitle(safeTitle);
        if (phrasesChanged) {
            replacePhrases(working, safePhrases);
        }
        if (targetUnit != null) {
            moveLesson(admin, target, targetUnit);
        }
        return saved(target);
    }

    private LessonResponses.KeyPhrase validateKeyPhrase(ClassRequests.KeyPhrase phrase) {
        return new LessonResponses.KeyPhrase(
                safety.requireSafeText(phrase.chinese(), 100, "Chinese is required for every key phrase."),
                safety.requireSafeText(phrase.pinyin(), 200, "Pinyin is required for every key phrase."),
                safety.requireSafeText(phrase.meaning(), 300, "Meaning is required for every key phrase."));
    }

    private void replacePhrases(Lesson working, List<LessonResponses.KeyPhrase> safePhrases) {
        var existing = keyPhraseRepository.findByLessonIdInOrderBySortOrderAscIdAsc(List.of(working.getId()));
        OrderedRows.writeByPosition(existing, safePhrases, LessonKeyPhrase::new, keyPhraseRepository, (saved, index, phrase) -> {
            saved.setLesson(working);
            saved.setChinese(phrase.chinese());
            saved.setPinyin(phrase.pinyin());
            saved.setMeaning(phrase.meaning());
            saved.setSortOrder(index + 1);
        });
    }

    /** Validates a unit move before creating a working copy or mutating phrases. */
    private LearningModule resolveMoveTarget(CoursePackage coursePackage, Lesson lesson, Long unitId) {
        if (unitId == null || unitId.equals(lesson.getModule().getId())) {
            return null;
        }
        return content.units(coursePackage).stream()
                .filter(candidate -> candidate.getId().equals(unitId))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Choose a unit of this class."));
    }

    /** Moving a lesson to another unit of the same class is structure: it applies at once and is audited when live. */
    private void moveLesson(User admin, EditTarget target, LearningModule unit) {
        Lesson lesson = target.lesson();
        int position = content.nextLessonPosition(unit);
        lesson.setModule(unit);
        lesson.setUnitPosition(position);
        if (target.version() != lesson) {
            target.version().setModule(unit);
            target.version().setUnitPosition(position);
        }
        if (target.coursePackage().getContentStatus() == ContentStatus.PUBLISHED
                && lesson.getContentStatus() == ContentStatus.PUBLISHED) {
            access.audit(admin, "ADMIN_LESSON_EDIT", lesson,
                    "Admin moved a published lesson to \"" + unit.getTitle() + "\".");
        }
    }

    /**
     * Checks title and editability, then validates and streams the video to disk OUTSIDE the class write lock so a
     * large upload never stalls concurrent learners or editors, before linking the upload in a short write transaction.
     */
    public AdminClassResponses.LessonEditor saveVideo(
            SecurityUserDetails currentUser,
            UUID operationId,
            Long lessonId,
            Instant expectedUpdatedAt,
            String title,
            Integer durationSeconds,
            MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "Choose a video file to upload.");
        }
        String safeTitle = safety.requireSafeText(title, 200, "Title is required.");
        transactions.readOnly(() -> {
            access.requireAdmin(currentUser);
            Lesson lesson = loadEditableLesson(lessonId);
            ClassAuthoringAccess.requireUnchanged(lesson, expectedUpdatedAt);
        });
        try (var staged = fileStorageService.stageRecordedVideo(file)) {
            return transactions.writeReadCommitted(() -> {
                User admin = access.lockAdmin(currentUser);
                // A second POST could contain different bytes. Only GET may reuse this receipt.
                return receipts.runWithReference(operationId, admin.getId(), videoIntent(lessonId), Long.class,
                        () -> replaceVideo(editTarget(lessonId, expectedUpdatedAt), admin, staged, safeTitle, durationSeconds),
                        editor -> editor.video().sourceVideoId(), ignored -> {
                            throw ClassAuthoringAccess.contentChanged();
                        });
            });
        }
    }

    private AdminClassResponses.LessonEditor replaceVideo(EditTarget editable, User admin,
            FileStorageService.StagedUpload staged, String title, Integer durationSeconds) {
        EditTarget target = prepareWrite(editable);
        UploadedFile uploadedFile = fileStorageService.saveStagedUpload(staged, admin);
        revisions.removeDraftVideos(target.version());
        RecordedLessonVideo video = new RecordedLessonVideo();
        video.setLesson(target.version());
        video.setSourceType(RecordedVideoSourceType.UPLOADED_FILE);
        video.setUploadedFile(uploadedFile);
        video.setTitle(title);
        video.setDurationSeconds(durationSeconds);
        videoRepository.save(video);
        return saved(target);
    }

    /** The recording of the version the editor shows, for the admin's own look at it: watching it records nothing. */
    @Transactional(readOnly = true)
    public StoredFileDownload streamVideo(Long lessonId, Long videoId) {
        Lesson lesson = access.requireLesson(lessonId);
        Lesson shown = content.revisionOf(lesson).orElse(lesson);
        return fileStorageService.loadRecordedVideo(content.requireRecording(shown.getId(), videoId));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor removeVideo(
            SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt) {
        access.lockAdmin(currentUser);
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        if (content.video(editable.version().getId()).isEmpty()) {
            return editorView(editable);
        }
        EditTarget target = prepareWrite(editable);
        revisions.removeDraftVideos(target.version());
        return saved(target);
    }

    /**
     * Fills one of the lesson's 3 activity slots: a lesson has exactly one Flashcards, one Tracing and one Matching
     * activity (the editor shows one slot per type), so a second activity of a type is refused; the slot's activity is
     * edited instead.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor addActivity(
            SecurityUserDetails currentUser, UUID operationId, Long lessonId, Instant expectedUpdatedAt, ClassRequests.Activity request) {
        return createPart(currentUser, operationId, List.of("lesson.activity.add", lessonId, request), admin -> {
            ClassActivityType type = LessonActivityEditor.parseType(request.type());
            EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
            activityEditor.requireSlotFree(editable.version(), type);
            LessonActivityEditor.ValidatedActivity validated = activityEditor.validate(type, request);
            EditTarget target = prepareWrite(editable);
            activityEditor.add(target.version(), admin, type, validated);
            return saved(target);
        });
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor updateActivity(
            SecurityUserDetails currentUser,
            Long lessonId,
            Instant expectedUpdatedAt,
            String type,
            Long activityId,
            ClassRequests.Activity request) {
        access.lockAdmin(currentUser);
        ClassActivityType pathType = LessonActivityEditor.parseType(type);
        if (pathType != LessonActivityEditor.parseType(request.type())) {
            throw new ResponseStatusException(BAD_REQUEST, "The activity type can't be changed.");
        }
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        LessonActivity existing = activityEditor.requireActivity(editable.version(), pathType, activityId);
        LessonActivityEditor.ValidatedActivity validated = activityEditor.validate(pathType, request);
        if (activityEditor.isUnchanged(existing, validated)) {
            return editorView(editable);
        }
        EditTarget target = prepareWrite(editable);
        LessonActivity activity = target.version() == editable.version()
                ? existing : activityEditor.requireActivity(target.version(), pathType, activityId);
        activityEditor.update(activity, validated);
        return saved(target);
    }

    /** Creates the lesson's quiz, named after the lesson; a lesson has one. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor addQuiz(
            SecurityUserDetails currentUser, UUID operationId,
            Long lessonId, Instant expectedUpdatedAt, ClassRequests.QuizSettings request) {
        return createPart(currentUser, operationId, List.of("lesson.quiz.add", lessonId, request), ignored -> {
            EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
            quizEditor.requireNoQuiz(editable.version());
            EditTarget target = prepareWrite(editable);
            quizEditor.addQuiz(target.version(), request.hintsAllowed());
            return saved(target);
        });
    }

    /**
     * Turns "Allow SparkBot hints" on or off. Like every other edit of a published lesson it goes to the working copy:
     * learners keep the published setting until the changes are published. The questions stay as they are, so this is
     * possible after learners have taken the quiz too.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor updateQuiz(
            SecurityUserDetails currentUser,
            Long lessonId, Instant expectedUpdatedAt, Long quizId, ClassRequests.QuizSettings request) {
        access.lockAdmin(currentUser);
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        Quiz quiz = quizEditor.requireQuiz(editable.version(), quizId);
        if (quiz.isHintsAllowed() == request.hintsAllowed()) {
            return editorView(editable);
        }
        EditTarget target = prepareWrite(editable);
        quizEditor.mapQuiz(target.version(), quiz).setHintsAllowed(request.hintsAllowed());
        return saved(target);
    }

    /**
     * Appends a question unless a one-based position is supplied, as when undoing a deletion.
     * An AI draft stays unchecked until an admin keeps or edits it.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor addQuestion(
            SecurityUserDetails currentUser, UUID operationId, Long lessonId, Instant expectedUpdatedAt, Long quizId, QuizQuestionRequest request) {
        return createPart(currentUser, operationId, List.of("lesson.question.add", lessonId, quizId, request), ignored -> {
            EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
            Quiz quiz = quizEditor.requireCanAddQuestion(editable.version(), quizId);
            LessonRevisionDiff.QuestionContent validated = quizEditor.validateQuestion(request);
            EditTarget target = prepareWrite(editable);
            quizEditor.addQuestion(quizEditor.mapQuiz(target.version(), quiz), request, validated);
            return saved(target);
        });
    }

    private AdminClassResponses.LessonEditor createPart(
            SecurityUserDetails currentUser, UUID operationId, List<?> intent, Function<User, AdminClassResponses.LessonEditor> write) {
        User admin = access.lockAdmin(currentUser);
        return receipts.runWithReference(operationId, currentUser.getUserId(), intent, Long.class, () -> write.apply(admin),
                AdminClassResponses.LessonEditor::lessonId, this::editor);
    }

    /** Saves the question; an edit checks an AI draft question too. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor updateQuestion(
            SecurityUserDetails currentUser,
            Long lessonId, Instant expectedUpdatedAt, Long questionId, QuizQuestionRequest request) {
        access.lockAdmin(currentUser);
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        QuizQuestion existing = quizEditor.requireCanEditQuestion(editable.lesson(), editable.version(), questionId);
        LessonRevisionDiff.QuestionContent validated = quizEditor.validateQuestion(request);
        if (quizEditor.isUnchanged(existing, validated)) {
            return editorView(editable);
        }
        EditTarget target = prepareWrite(editable);
        quizEditor.updateQuestion(quizEditor.mapQuestion(target.version(), existing), validated);
        return saved(target);
    }

    /** Keeps an AI draft question as it is: it is checked. Keeping a checked question changes nothing. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor keepQuestion(
            SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt, Long questionId) {
        access.lockAdmin(currentUser);
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        QuizQuestion existing = quizEditor.requireCanEditQuestion(editable.lesson(), editable.version(), questionId);
        if (!existing.isAiDraft()) {
            return editorView(editable);
        }
        EditTarget target = prepareWrite(editable);
        quizEditor.mapQuestion(target.version(), existing).setAiDraft(false);
        return saved(target);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor deleteQuestion(
            SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt, Long questionId) {
        access.lockAdmin(currentUser);
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        QuizQuestion existing = quizEditor.requireCanEditQuestion(editable.lesson(), editable.version(), questionId);
        EditTarget target = prepareWrite(editable);
        quizEditor.deleteQuestion(quizEditor.mapQuestion(target.version(), existing));
        return saved(target);
    }

    private AdminClassResponses.LessonEditor editorView(EditTarget editable) {
        return assembler.view(editable.coursePackage(), editable.lesson(), editable.version());
    }

    /**
     * Returns how many questions AI can draft, up to {@value LessonQuizEditor#QUESTION_COUNT} for a new quiz.
     * Rejects full or locked quizzes and archived lessons or classes.
     */
    @Transactional(readOnly = true)
    public int openQuestionSlots(Long lessonId) {
        Lesson lesson = loadEditableLesson(lessonId);
        return quizEditor.openQuestionSlots(content.revisionOf(lesson).orElse(lesson));
    }

    /**
     * Publishes the lesson: a draft goes live with its parts ("Lesson published"), and the unpublished changes of a
     * published lesson replace what learners see ("Lesson edited"). Either way the version published must be complete
     * ({@link AdminClassResponses.Checklist}). Saving a draft is not audited; publishing it is.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor publish(SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt) {
        User admin = access.lockAdmin(currentUser);
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        Lesson lesson = locked.lesson();
        return switch (lesson.getContentStatus()) {
            case DRAFT -> {
                var steps = content.steps(lesson);
                var parts = assembler.requireComplete(steps);
                requirePublishedCapacity(locked.coursePackage());
                lesson.setContentStatus(ContentStatus.PUBLISHED);
                steps.activities().forEach(activity -> activity.setContentStatus(ContentStatus.PUBLISHED));
                steps.quiz().orElseThrow().setContentStatus(ContentStatus.PUBLISHED);
                access.audit(admin, "ADMIN_LESSON_PUBLISH", lesson, "Admin published a lesson.");
                access.recordLessonChange(locked.coursePackage(), lesson);
                // Whoever joined the class before has one more lesson to finish, even after completing the others.
                if (locked.coursePackage().getContentStatus() == ContentStatus.PUBLISHED) {
                    learnerNotifications.lessonAdded(locked.coursePackage().getId(), lesson.getId());
                }
                yield assembler.view(locked.coursePackage(), lesson, lesson, false, parts);
            }
            case PUBLISHED -> {
                Lesson revision = content.revisionOf(lesson)
                        .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "There are no unpublished changes to publish."));
                var steps = content.steps(revision);
                var parts = assembler.requireComplete(steps);
                LessonRevisionService.Applied applied = revisions.applyRevision(steps, parts);
                if (applied.content() || applied.setting()) {
                    access.audit(admin, "ADMIN_LESSON_EDIT", lesson, "Admin published changes to a lesson.");
                }
                // Flush before capturing the audience, so a previous broadcast finishes first.
                var published = savedLesson(locked);
                if (applied.content() && locked.coursePackage().getContentStatus() == ContentStatus.PUBLISHED) {
                    learnerNotifications.lessonUpdated(locked.coursePackage().getId(), lesson.getId());
                }
                yield published;
            }
            case ARCHIVED -> throw new ResponseStatusException(CONFLICT, LESSON_ARCHIVED);
        };
    }

    /** Drops the unpublished changes of a published lesson; learners never saw them. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor discardRevision(
            SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt) {
        access.lockAdmin(currentUser);
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        Lesson lesson = locked.lesson();
        requireLessonEditable(lesson);
        Lesson revision = content.revisionOf(lesson)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "This lesson has no changes to discard."));
        revisions.deleteLessonTree(revision);
        access.recordLessonChange(locked.coursePackage(), lesson);
        return assembler.view(locked.coursePackage(), lesson, lesson, false);
    }

    /**
     * Archives the lesson: learners can't open it any more (their progress is kept), and it is read-only until it is
     * restored. Unpublished changes wait with it.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor archive(SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt) {
        User admin = access.lockAdmin(currentUser);
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        Lesson lesson = locked.lesson();
        if (lesson.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "This lesson is already archived.");
        }
        if (locked.coursePackage().getContentStatus() == ContentStatus.PUBLISHED
                && lesson.getContentStatus() == ContentStatus.PUBLISHED
                && content.publishedLessonCount(locked.coursePackage()) <= 1) {
            throw new ResponseStatusException(CONFLICT,
                    "A published class needs at least one published lesson. Archive the class instead.");
        }
        lesson.setStatusBeforeArchive(lesson.getContentStatus());
        lesson.setContentStatus(ContentStatus.ARCHIVED);
        access.audit(admin, "ADMIN_LESSON_ARCHIVE", lesson, "Admin archived a lesson.");
        // Flush the archive before withdrawing notices. Delivery locks the same lesson before writing them.
        var archived = savedLesson(locked);
        learnerNotifications.lessonWithdrawn(lesson.getId());
        return archived;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor restore(SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt) {
        User admin = access.lockAdmin(currentUser);
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        Lesson lesson = locked.lesson();
        if (lesson.getContentStatus() != ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "Only an archived lesson can be restored.");
        }
        ContentStatus restoredStatus = lesson.getStatusBeforeArchive();
        if (restoredStatus == ContentStatus.PUBLISHED) {
            requirePublishedCapacity(locked.coursePackage());
        }
        lesson.setContentStatus(restoredStatus);
        lesson.setStatusBeforeArchive(null);
        access.audit(admin, "ADMIN_LESSON_RESTORE", lesson, "Admin restored a lesson.");
        // Flush before capturing the audience, as in publish.
        var restored = savedLesson(locked);
        if (restoredStatus == ContentStatus.PUBLISHED && locked.coursePackage().getContentStatus() == ContentStatus.PUBLISHED) {
            learnerNotifications.lessonRestored(locked.coursePackage().getId(), lesson.getId());
        }
        return restored;
    }

    private AdminClassResponses.LessonEditor savedLesson(ClassAuthoringAccess.LockedLesson locked) {
        access.recordLessonChange(locked.coursePackage(), locked.lesson());
        return assembler.view(locked.coursePackage(), locked.lesson());
    }

    private void requirePublishedCapacity(CoursePackage coursePackage) {
        if (content.isFull(coursePackage)) {
            throw new ResponseStatusException(CONFLICT, "A published class can have at most 6 published lessons.");
        }
    }

    /**
     * Records the change and answers with the editor. A working copy left with nothing to publish (its edits were
     * undone) is dropped, unless question corrections wait in it.
     */
    private AdminClassResponses.LessonEditor saved(EditTarget target) {
        Lesson shown = target.version();
        boolean changed = false;
        if (shown.getRevisionOf() != null) {
            changed = revisionDiff.hasChanges(shown);
            if (!changed && !revisionDiff.correctionsWaiting(shown)) {
                revisions.deleteLessonTree(shown);
                shown = target.lesson();
            }
        }
        access.recordLessonChange(target.coursePackage(), target.lesson());
        return assembler.view(target.coursePackage(), target.lesson(), shown, changed);
    }
}
