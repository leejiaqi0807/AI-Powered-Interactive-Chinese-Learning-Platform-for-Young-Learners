package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.classes.AdminClassResponses;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.dto.classes.QuizQuestionRequest;
import com.example.aichinese.dto.classes.QuizRequest;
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

    /** A lesson quiz has exactly this many questions. */
    static final int QUIZ_QUESTIONS = 5;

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

    private EditTarget editTarget(Long lessonId, Instant expectedUpdatedAt) {
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        Lesson lesson = locked.lesson();
        requireLessonEditable(lesson);
        Lesson version = lesson.getContentStatus() == ContentStatus.PUBLISHED
                ? content.revisionOf(lesson).orElse(lesson) : lesson;
        return new EditTarget(lesson, locked.coursePackage(), version);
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

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor saveContent(
            SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt, ClassRequests.LessonContent request) {
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        Lesson lesson = editable.lesson();
        LearningModule targetUnit = resolveMoveTarget(editable.coursePackage(), lesson, request.unitId());
        String safeTitle = safety.requireSafeText(request.title(), 200, "Lesson title is required.");
        List<LessonResponses.KeyPhrase> safePhrases = new ArrayList<>(request.keyPhrases().size());
        for (ClassRequests.KeyPhrase phrase : request.keyPhrases()) {
            String chinese = safety.requireSafeText(phrase.chinese(), 100, "Chinese is required for every key phrase.");
            String pinyin = safety.requireSafeText(phrase.pinyin(), 200, "Pinyin is required for every key phrase.");
            String meaning = safety.requireSafeText(phrase.meaning(), 300, "Meaning is required for every key phrase.");
            safePhrases.add(new LessonResponses.KeyPhrase(chinese, pinyin, meaning));
        }
        boolean phrasesChanged = !content.keyPhraseViews(editable.version().getId()).equals(safePhrases);
        if (!phrasesChanged && safeTitle.equals(editable.version().getTitle())) {
            if (targetUnit != null) {
                moveLesson(currentUser, editable, targetUnit);
                access.recordLessonChange(editable.coursePackage(), lesson);
            }
            return noOpView(editable);
        }

        EditTarget target = prepareWrite(editable);
        Lesson working = target.version();
        working.setTitle(safeTitle);
        if (phrasesChanged) {
            replacePhrases(working, safePhrases);
        }
        if (targetUnit != null) {
            moveLesson(currentUser, target, targetUnit);
        }
        return saved(target);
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
    private void moveLesson(SecurityUserDetails currentUser, EditTarget target, LearningModule unit) {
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
            access.audit(access.requireAdmin(currentUser), "ADMIN_LESSON_EDIT", lesson,
                    "Admin moved a published lesson to \"" + unit.getTitle() + "\".");
        }
    }

    /**
     * Checks title and editability, then validates and streams the video to disk OUTSIDE the class write lock so a
     * large upload never stalls concurrent learners or editors, before linking the upload in a short write transaction.
     */
    public AdminClassResponses.LessonEditor saveVideo(
            SecurityUserDetails currentUser,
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
            Lesson lesson = access.requireLesson(lessonId);
            ClassAuthoringAccess.requireNotArchived(lesson.getModule().getCoursePackage());
            requireLessonEditable(lesson);
            ClassAuthoringAccess.requireUnchanged(lesson, expectedUpdatedAt);
        });
        try (var staged = fileStorageService.stageRecordedVideo(file)) {
            return transactions.writeReadCommitted(() -> {
                User admin = access.requireAdmin(currentUser);
                EditTarget target = prepareWrite(editTarget(lessonId, expectedUpdatedAt));
                UploadedFile uploadedFile = fileStorageService.saveStagedUpload(staged, admin);
                revisions.removeDraftVideos(target.version());
                RecordedLessonVideo video = new RecordedLessonVideo();
                video.setLesson(target.version());
                video.setSourceType(RecordedVideoSourceType.UPLOADED_FILE);
                video.setUploadedFile(uploadedFile);
                video.setTitle(safeTitle);
                video.setDurationSeconds(durationSeconds);
                videoRepository.save(video);
                return saved(target);
            });
        }
    }

    /** The recording of the version the editor shows, for the admin's own look at it: watching it records nothing. */
    @Transactional(readOnly = true)
    public StoredFileDownload streamVideo(Long lessonId, Long videoId) {
        Lesson lesson = access.requireLesson(lessonId);
        return content.video(content.revisionOf(lesson).orElse(lesson).getId())
                .filter(video -> video.getId().equals(videoId) && video.getUploadedFile() != null)
                .map(video -> fileStorageService.loadRecordedVideo(video.getUploadedFile()))
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Recorded video was not found."));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor removeVideo(Long lessonId, Instant expectedUpdatedAt) {
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        if (content.video(editable.version().getId()).isEmpty()) {
            return noOpView(editable);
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
        return createPart(currentUser, operationId, List.of("lesson.activity.add", lessonId, request), () -> {
            ClassActivityType type = LessonActivityEditor.parseType(request.type());
            EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
            activityEditor.requireSlotFree(editable.version(), type);
            LessonActivityEditor.ValidatedActivity validated = activityEditor.validate(type, request);
            User admin = access.requireAdmin(currentUser);
            EditTarget target = prepareWrite(editable);
            activityEditor.add(target.version(), admin, type, validated);
            return saved(target);
        });
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor updateActivity(
            Long lessonId,
            Instant expectedUpdatedAt,
            String type,
            Long activityId,
            ClassRequests.Activity request) {
        ClassActivityType pathType = LessonActivityEditor.parseType(type);
        if (pathType != LessonActivityEditor.parseType(request.type())) {
            throw new ResponseStatusException(BAD_REQUEST, "The activity type can't be changed.");
        }
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        LessonActivity existing = activityEditor.requireActivity(editable.version(), pathType, activityId);
        LessonActivityEditor.ValidatedActivity validated = activityEditor.validate(pathType, request);
        if (activityEditor.isUnchanged(existing, validated)) {
            return noOpView(editable);
        }
        EditTarget target = prepareWrite(editable);
        LessonActivity toUpdate = editable.needsWorkingCopy()
                ? activityEditor.requireActivity(target.version(), pathType, activityId)
                : existing;
        activityEditor.update(toUpdate, validated);
        return saved(target);
    }

    /** Creates the lesson's quiz; a lesson has one. "Allow SparkBot hints" is off unless the request turns it on. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor addQuiz(
            SecurityUserDetails currentUser, UUID operationId, Long lessonId, Instant expectedUpdatedAt, QuizRequest request) {
        return createPart(currentUser, operationId, List.of("lesson.quiz.add", lessonId, request), () -> {
            EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
            quizEditor.requireNoQuiz(editable.version());
            String safeTitle = quizEditor.validateQuiz(request);
            EditTarget target = prepareWrite(editable);
            quizEditor.addQuiz(target.version(), safeTitle, request);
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
            Long lessonId, Instant expectedUpdatedAt, Long quizId, ClassRequests.QuizSettings request) {
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        Quiz existing = quizEditor.requireQuiz(editable.version(), quizId);
        if (existing.isHintsAllowed() == request.hintsAllowed()) {
            return noOpView(editable);
        }
        EditTarget target = prepareWrite(editable);
        writableQuiz(target, existing).setHintsAllowed(request.hintsAllowed());
        return saved(target);
    }

    /**
     * Adds a question; a quiz holds at most {@link #QUIZ_QUESTIONS}. {@code position} (1-based, optional) puts it at
     * that place, so the Undo of a deletion brings a question back where it was; without one it goes last. A question
     * taken from the AI quiz draft ({@code aiDraft}) stays an unchecked AI draft until an admin keeps or edits it.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor addQuestion(
            SecurityUserDetails currentUser, UUID operationId, Long lessonId, Instant expectedUpdatedAt, Long quizId, QuizQuestionRequest request) {
        return createPart(currentUser, operationId, List.of("lesson.question.add", lessonId, quizId, request), () -> {
            EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
            Quiz existing = quizEditor.requireCanAddQuestion(editable.version(), quizId);
            LessonRevisionDiff.QuestionContent validated = quizEditor.validateQuestion(request);
            EditTarget target = prepareWrite(editable);
            quizEditor.addQuestion(writableQuiz(target, existing), request, validated);
            return saved(target);
        });
    }

    private AdminClassResponses.LessonEditor createPart(
            SecurityUserDetails currentUser, UUID operationId, List<?> intent, Supplier<AdminClassResponses.LessonEditor> write) {
        return receipts.runWithReference(operationId, currentUser.getUserId(), intent, Long.class, write,
                AdminClassResponses.LessonEditor::lessonId, this::editor);
    }

    private Quiz writableQuiz(EditTarget target, Quiz quiz) {
        return target.version().equals(quiz.getLesson()) ? quiz : quizEditor.requireQuiz(target.version(), quiz.getId());
    }

    private QuizQuestion writableQuestion(EditTarget target, QuizQuestion question) {
        return target.version().equals(question.getQuiz().getLesson())
                ? question : quizEditor.mapQuestion(target.version(), question, false);
    }

    /** Saves the question; an edit checks an AI draft question too. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor updateQuestion(
            Long lessonId, Instant expectedUpdatedAt, Long questionId, QuizQuestionRequest request) {
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        QuizQuestion existing = quizEditor.requireCanEditQuestion(editable.lesson(), editable.version(), questionId);
        LessonRevisionDiff.QuestionContent validated = quizEditor.validateQuestion(request);
        if (quizEditor.isUnchanged(existing, validated)) {
            return noOpView(editable);
        }
        EditTarget target = prepareWrite(editable);
        quizEditor.updateQuestion(writableQuestion(target, existing), validated);
        return saved(target);
    }

    /** Keeps an AI draft question as it is: it is checked. Keeping a checked question changes nothing. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor keepQuestion(Long lessonId, Instant expectedUpdatedAt, Long questionId) {
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        QuizQuestion existing = quizEditor.requireCanEditQuestion(editable.lesson(), editable.version(), questionId);
        if (!existing.isAiDraft()) {
            return noOpView(editable);
        }
        EditTarget target = prepareWrite(editable);
        writableQuestion(target, existing).setAiDraft(false);
        return saved(target);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor deleteQuestion(Long lessonId, Instant expectedUpdatedAt, Long questionId) {
        EditTarget editable = editTarget(lessonId, expectedUpdatedAt);
        QuizQuestion existing = quizEditor.requireCanEditQuestion(editable.lesson(), editable.version(), questionId);
        EditTarget target = prepareWrite(editable);
        quizEditor.deleteQuestion(writableQuestion(target, existing));
        return saved(target);
    }

    private AdminClassResponses.LessonEditor noOpView(EditTarget editable) {
        return assembler.view(editable.coursePackage(), editable.lesson(), editable.version());
    }

    /**
     * How many questions the AI quiz draft may write for the lesson's quiz: the places left of its
     * {@link #QUIZ_QUESTIONS} (all of them while the lesson has no quiz). Refused when the quiz is full or its
     * questions are locked, and while the lesson or its class is archived.
     */
    @Transactional(readOnly = true)
    public int openQuestionSlots(Long lessonId) {
        Lesson lesson = access.requireLesson(lessonId);
        ClassAuthoringAccess.requireNotArchived(lesson.getModule().getCoursePackage());
        requireLessonEditable(lesson);
        return quizEditor.openQuestionSlots(content.revisionOf(lesson).orElse(lesson));
    }

    /**
     * Publishes the lesson: a draft goes live with its parts ("Lesson published"), and the unpublished changes of a
     * published lesson replace what learners see ("Lesson edited"). Either way the version published must be complete
     * ({@link AdminClassResponses.Checklist}). Saving a draft is not audited; publishing it is.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor publish(SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt) {
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        User admin = access.requireAdmin(currentUser);
        Lesson lesson = locked.lesson();
        switch (lesson.getContentStatus()) {
            case DRAFT -> {
                var parts = assembler.requireComplete(lesson);
                requirePublishedCapacity(locked.coursePackage());
                revisions.publishNewLesson(lesson);
                access.audit(admin, "ADMIN_LESSON_PUBLISH", lesson, "Admin published a lesson.");
                // Whoever joined the class before has one more lesson to finish, even after completing the others.
                if (locked.coursePackage().getContentStatus() == ContentStatus.PUBLISHED) {
                    learnerNotifications.lessonAdded(locked.coursePackage().getId(), locked.coursePackage().getTitle(),
                            lesson.getId(), lesson.getTitle());
                }
                access.recordLessonChange(locked.coursePackage(), lesson);
                return assembler.view(locked.coursePackage(), lesson, lesson, false, parts);
            }
            case PUBLISHED -> {
                Lesson revision = content.revisionOf(lesson)
                        .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "There are no unpublished changes to publish."));
                assembler.requireComplete(revision);
                LessonRevisionService.Applied applied = revisions.applyRevision(revision);
                if (applied.content() || applied.setting()) {
                    access.audit(admin, "ADMIN_LESSON_EDIT", lesson, "Admin published changes to a lesson.");
                    // The learners of a published class hear of new content ("Lesson updated"); a draft class has none yet.
                    if (applied.content() && locked.coursePackage().getContentStatus() == ContentStatus.PUBLISHED) {
                        learnerNotifications.lessonUpdated(locked.coursePackage().getId(), locked.coursePackage().getTitle(),
                                lesson.getId(), lesson.getTitle());
                    }
                }
            }
            case ARCHIVED -> throw new ResponseStatusException(CONFLICT, LESSON_ARCHIVED);
        }
        access.recordLessonChange(locked.coursePackage(), lesson);
        return assembler.view(locked.coursePackage(), lesson);
    }

    /** Drops the unpublished changes of a published lesson; learners never saw them. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor discardRevision(Long lessonId, Instant expectedUpdatedAt) {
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
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        User admin = access.requireAdmin(currentUser);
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
        learnerNotifications.lessonWithdrawn(lesson.getId());
        access.audit(admin, "ADMIN_LESSON_ARCHIVE", lesson, "Admin archived a lesson.");
        access.recordLessonChange(locked.coursePackage(), lesson);
        return assembler.view(locked.coursePackage(), lesson);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor restore(SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt) {
        ClassAuthoringAccess.LockedLesson locked = lockLessonForAuthoring(lessonId, expectedUpdatedAt);
        User admin = access.requireAdmin(currentUser);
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
        access.recordLessonChange(locked.coursePackage(), lesson);
        return assembler.view(locked.coursePackage(), lesson);
    }

    private void requirePublishedCapacity(CoursePackage coursePackage) {
        if (content.isFull(coursePackage)) {
            throw new ResponseStatusException(CONFLICT, "A published class can have at most 6 published lessons.");
        }
    }

    /**
     * Marks the working copy as changed and answers with the editor. A working copy left with nothing to publish (only a
     * move to another unit, which applies at once, or an edit undone) is dropped, unless question corrections wait in it.
     */
    private AdminClassResponses.LessonEditor saved(EditTarget target) {
        Lesson working = target.version();
        boolean isRevision = working.getRevisionOf() != null;
        boolean changed = isRevision && revisionDiff.hasChanges(working);
        if (isRevision && !changed && !revisionDiff.correctionsWaiting(working)) {
            revisions.deleteLessonTree(working);
            access.recordLessonChange(target.coursePackage(), target.lesson());
            return assembler.view(target.coursePackage(), target.lesson(), target.lesson(), false);
        }
        if (isRevision) {
            working.touch();
        }
        access.recordLessonChange(target.coursePackage(), target.lesson());
        return assembler.view(target.coursePackage(), target.lesson(), working, changed);
    }
}
