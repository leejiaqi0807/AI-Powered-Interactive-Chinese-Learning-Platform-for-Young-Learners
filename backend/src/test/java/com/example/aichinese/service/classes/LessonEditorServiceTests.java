package com.example.aichinese.service.classes;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.HttpErrorAssertions.assertHttpErrorContaining;
import static com.example.aichinese.support.TestPrincipals.userWithRoles;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.Collections;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.dto.classes.AdminClassResponses;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.dto.classes.QuizOptionRequest;
import com.example.aichinese.dto.classes.QuizQuestionRequest;
import com.example.aichinese.dto.classes.QuizRequest;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.ClassActivityType;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.FlashcardItemRepository;
import com.example.aichinese.repository.LessonKeyPhraseRepository;
import com.example.aichinese.repository.MatchingGameItemRepository;
import com.example.aichinese.repository.OperationReceiptRepository;
import com.example.aichinese.repository.QuizOptionRepository;
import com.example.aichinese.repository.QuizQuestionRepository;
import com.example.aichinese.repository.QuizRepository;
import com.example.aichinese.repository.RecordedLessonVideoRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.ContentSafetyService;
import com.example.aichinese.service.FileStorageService;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.TransactionRunner;
import com.example.aichinese.service.learn.LearnerNotifications;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.persistence.EntityManager;

/** Rules of the admin lesson editor checked before anything is copied or stored. */
class LessonEditorServiceTests {

    private static final long LESSON_ID = 5L;
    private static final long QUESTION_ID = 301L;

    private final ClassAuthoringAccess access = mock(ClassAuthoringAccess.class);
    private final ClassContentSupport content = mock(ClassContentSupport.class);
    private final LessonRevisionService revisions = mock(LessonRevisionService.class);
    private final LessonRevisionDiff revisionDiff = mock(LessonRevisionDiff.class);
    private final QuizRepository quizRepository = mock(QuizRepository.class);
    private final QuizQuestionRepository quizQuestionRepository = mock(QuizQuestionRepository.class);
    private final QuizOptionRepository quizOptionRepository = mock(QuizOptionRepository.class);
    private final FileStorageService fileStorage = mock(FileStorageService.class);
    private final ContentSafetyService safety = mock(ContentSafetyService.class);
    private final LessonActivityEditor activityEditor = new LessonActivityEditor(content,
            mock(EntityManager.class), mock(FlashcardItemRepository.class), mock(MatchingGameItemRepository.class),
            safety);
    private final LessonQuizEditor quizEditor = new LessonQuizEditor(content, revisionDiff, quizRepository,
            quizQuestionRepository, quizOptionRepository, safety);
    private final LessonEditorService editor = new LessonEditorService(access, content, revisions, revisionDiff,
            mock(LessonEditorAssembler.class), activityEditor, quizEditor,
            mock(LessonKeyPhraseRepository.class), mock(RecordedLessonVideoRepository.class), fileStorage, safety,
            mock(LearnerNotifications.class), new TransactionRunner(mock(PlatformTransactionManager.class)),
            new OperationReceipts(mock(OperationReceiptRepository.class), new ObjectMapper()));
    private final LessonEditorAssembler realAssembler = new LessonEditorAssembler(
            content, revisionDiff, quizOptionRepository, new UploadProperties());
    private final User adminUser = userWithRoles(9L, RoleName.ADMIN);
    private final SecurityUserDetails admin = new SecurityUserDetails(adminUser, true, "session-1");

    /** Checks that an invalid title is rejected before locking or touching storage. */
    @Test
    void aRefusedVideoTitleStoresNoFile() {
        when(safety.requireSafeText(any(), anyInt(), any()))
                .thenThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "Title is required."));
        MockMultipartFile file = new MockMultipartFile("file", "lesson.mp4", "video/mp4", new byte[] { 1, 2, 3 });

        assertHttpError(() -> editor.saveVideo(admin, LESSON_ID, null, "Unsafe title", 30, file),
                400, "Title is required.");
        verifyNoInteractions(fileStorage, access, revisions);
    }

    /** A published lesson with its quiz and no working copy yet: refused before a working copy is built. */
    @Test
    void aSecondQuizIsRefusedBeforeAPublishedLessonIsCopied() {
        stubPublishedLesson();
        when(quizRepository.existsByLessonId(LESSON_ID)).thenReturn(true);

        assertHttpError(() -> editor.addQuiz(admin, null, LESSON_ID, null, new QuizRequest("Second quiz", null)),
                409, "This lesson already has a quiz.");
        verify(revisions, never()).createRevision(any());
        verify(quizRepository, never()).save(any());
    }

    /** A published lesson that already has an activity of the requested type is rejected before cloning. */
    @Test
    void aDuplicateActivityIsRefusedBeforeAPublishedLessonIsCopied() {
        stubPublishedLesson();
        when(content.activities(LESSON_ID, ClassActivityType.FLASHCARDS)).thenReturn(List.of(new Flashcard()));

        assertHttpError(() -> editor.addActivity(admin, null, LESSON_ID, null,
                new ClassRequests.Activity("FLASHCARDS", "Cards", null, null, null)),
                409, "This lesson already has an activity of this type.");
        verify(revisions, never()).createRevision(any());
    }

    /** Invalid activity inputs (e.g. too few matching pairs) are rejected before cloning a published lesson. */
    @Test
    void invalidActivityInputIsRefusedBeforeAPublishedLessonIsCopied() {
        stubPublishedLesson();
        when(content.activities(LESSON_ID, ClassActivityType.MATCHING)).thenReturn(List.of());
        stubPassThroughSafety();

        ClassRequests.Activity tooFewPairs = new ClassRequests.Activity("MATCHING", "Match", null,
                List.of(new ClassRequests.MatchPair("你好", "nǐ hǎo", "hello")), null);
        assertHttpError(() -> editor.addActivity(admin, null, LESSON_ID, null, tooFewPairs),
                400, "A matching activity needs at least 2 pairs.");
        verify(revisions, never()).createRevision(any());
    }

    /** A published lesson with a locked quiz rejects adding a question before creating a working copy. */
    @Test
    void addingAQuestionToALockedQuizIsRefusedBeforeAPublishedLessonIsCopied() {
        Lesson lesson = stubPublishedLesson();
        Quiz quiz = quizFor(lesson, 88L);
        when(content.quiz(LESSON_ID)).thenReturn(Optional.of(quiz));
        when(revisionDiff.questionsLocked(quiz)).thenReturn(true);

        assertHttpErrorContaining(() -> editor.addQuestion(admin, null, LESSON_ID, null, 88L, validChoiceQuestion()),
                400, "submitted attempts");
        verify(revisions, never()).createRevision(any());
    }

    /** A published lesson with a full 5-question quiz rejects adding a 6th question before cloning. */
    @Test
    void addingAQuestionToAFullQuizIsRefusedBeforeAPublishedLessonIsCopied() {
        Lesson lesson = stubPublishedLesson();
        Quiz quiz = quizFor(lesson, 88L);
        when(content.quiz(LESSON_ID)).thenReturn(Optional.of(quiz));
        when(quizQuestionRepository.countByQuizId(88L)).thenReturn(5L);

        assertHttpErrorContaining(() -> editor.addQuestion(admin, null, LESSON_ID, null, 88L, validChoiceQuestion()),
                400, "exactly 5 questions");
        verify(revisions, never()).createRevision(any());
    }

    /** Invalid question payloads are rejected before cloning a published lesson on add and update. */
    @Test
    void invalidQuestionPayloadIsRefusedBeforeAPublishedLessonIsCopied() {
        Lesson lesson = stubPublishedLesson();
        Quiz quiz = quizFor(lesson, 88L);
        QuizQuestion question = questionFor(quiz);
        when(content.quiz(LESSON_ID)).thenReturn(Optional.of(quiz));
        when(quizQuestionRepository.countByQuizId(88L)).thenReturn(2L);
        when(quizQuestionRepository.findById(QUESTION_ID)).thenReturn(Optional.of(question));
        stubPassThroughSafety();

        QuizQuestionRequest duplicateOptions = new QuizQuestionRequest(
                "MULTIPLE_CHOICE", "Prompt", null, 2,
                List.of(new QuizOptionRequest("Same", true, null), new QuizOptionRequest("Same", false, null)),
                null, null, null, null, null, null);
        assertHttpError(() -> editor.addQuestion(admin, null, LESSON_ID, null, 88L, duplicateOptions),
                400, "The answers of a question must all be different.");
        assertHttpError(() -> editor.updateQuestion(LESSON_ID, null, QUESTION_ID, duplicateOptions),
                400, "The answers of a question must all be different.");
        verify(revisions, never()).createRevision(any());
    }

    /** Locked published quizzes reject update, keep and delete question edits before cloning. */
    @Test
    void editingOrDeletingQuestionsOfALockedQuizIsRefusedBeforeAPublishedLessonIsCopied() {
        Lesson lesson = stubPublishedLesson();
        Quiz quiz = quizFor(lesson, 88L);
        QuizQuestion question = questionFor(quiz);
        when(quizQuestionRepository.findById(QUESTION_ID)).thenReturn(Optional.of(question));
        when(revisionDiff.questionsLocked(quiz)).thenReturn(true);

        assertHttpErrorContaining(() -> editor.updateQuestion(LESSON_ID, null, QUESTION_ID, validChoiceQuestion()),
                400, "submitted attempts");
        assertHttpErrorContaining(() -> editor.keepQuestion(LESSON_ID, null, QUESTION_ID), 400, "submitted attempts");
        assertHttpErrorContaining(() -> editor.deleteQuestion(LESSON_ID, null, QUESTION_ID), 400, "submitted attempts");
        verify(revisions, never()).createRevision(any());
    }

    /** Draft lessons preserve 409/404 status-code precedence ahead of 400 payload validation. */
    @Test
    void draftLessonsPreserveConflictAndNotFoundPrecedenceBeforePayloadValidation() {
        Lesson draft = lesson(ContentStatus.DRAFT);
        when(access.lockLesson(LESSON_ID))
                .thenReturn(new ClassAuthoringAccess.LockedLesson(classWith(ContentStatus.DRAFT), draft));
        when(content.activities(LESSON_ID, ClassActivityType.FLASHCARDS)).thenReturn(List.of(new Flashcard()));
        when(quizRepository.existsByLessonId(LESSON_ID)).thenReturn(true);
        when(safety.requireSafeText(any(), anyInt(), any()))
                .thenThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsafe text"));

        ClassRequests.Activity invalidActivity = new ClassRequests.Activity("FLASHCARDS", "", null, null, null);
        assertHttpError(() -> editor.addActivity(admin, null, LESSON_ID, null, invalidActivity), 409);
        assertHttpError(() -> editor.updateActivity(LESSON_ID, null, "FLASHCARDS", 999L, invalidActivity), 404);
        assertHttpError(() -> editor.addQuiz(admin, null, LESSON_ID, null, new QuizRequest("", null)), 409);
    }

    /** An archived class is read-only: nothing is copied or stored. */
    @Test
    void aLessonOfAnArchivedClassIsNotEdited() {
        Lesson lesson = lesson(ContentStatus.PUBLISHED);
        when(access.lockLesson(LESSON_ID))
                .thenReturn(new ClassAuthoringAccess.LockedLesson(classWith(ContentStatus.ARCHIVED), lesson));

        assertHttpError(() -> editor.addQuiz(admin, null, LESSON_ID, null, new QuizRequest("Quiz", null)),
                409, "Restore the class before you edit it.");
        verify(revisions, never()).createRevision(any());
    }

    /** saveContent enforces 409 archived-lesson/class precedence ahead of unit-move and text validation. */
    @Test
    void saveContentPreservesArchivedPrecedenceBeforeUnitMoveAndSafetyValidation() {
        Lesson archived = lesson(ContentStatus.ARCHIVED);
        LearningModule currentUnit = new LearningModule();
        currentUnit.setId(10L);
        archived.setModule(currentUnit);
        CoursePackage activeClass = classWith(ContentStatus.PUBLISHED);
        when(access.lockLesson(LESSON_ID)).thenReturn(new ClassAuthoringAccess.LockedLesson(activeClass, archived));
        when(safety.requireSafeText(any(), anyInt(), any()))
                .thenThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "Lesson title is required."));

        ClassRequests.LessonContent request = new ClassRequests.LessonContent("", 999L, List.of());
        assertHttpError(() -> editor.saveContent(admin, LESSON_ID, null, request),
                409, "Restore the lesson before you edit it.");
        verifyNoInteractions(safety);
    }

    /** Moving a published lesson inside a published class records an audit entry without cloning the lesson. */
    @Test
    void movingAPublishedLessonInAPublishedClassIsAuditedImmediately() {
        CoursePackage liveClass = classWith(ContentStatus.PUBLISHED);
        Lesson published = stubPublishedLesson(liveClass);
        published.setTitle("Greetings");
        LearningModule unitOne = new LearningModule();
        unitOne.setId(10L);
        unitOne.setTitle("Unit 1");
        LearningModule unitTwo = new LearningModule();
        unitTwo.setId(20L);
        unitTwo.setTitle("Unit 2");
        published.setModule(unitOne);
        when(content.units(liveClass)).thenReturn(List.of(unitOne, unitTwo));
        when(content.keyPhraseViews(LESSON_ID)).thenReturn(List.of());
        when(content.nextLessonPosition(unitTwo)).thenReturn(3);
        stubPassThroughSafety();
        when(access.requireAdmin(admin)).thenReturn(adminUser);

        editor.saveContent(admin, LESSON_ID, null, new ClassRequests.LessonContent("Greetings", 20L, List.of()));

        assertThat(published.getModule()).isSameAs(unitTwo);
        assertThat(published.getUnitPosition()).isEqualTo(3);
        verify(revisions, never()).createRevision(any());
        verify(access).audit(adminUser, "ADMIN_LESSON_EDIT", published,
                "Admin moved a published lesson to \"Unit 2\".");
    }

    /** No-op removeVideo, updateActivity and updateQuestion on published lessons do not clone the lesson. */
    @Test
    void noOpEditsOnPublishedLessonsDoNotCreateAWorkingCopy() {
        Lesson published = stubPublishedLesson();
        when(content.video(LESSON_ID)).thenReturn(Optional.empty());
        stubPassThroughSafety();

        editor.removeVideo(LESSON_ID, null);

        Flashcard existingCards = new Flashcard();
        existingCards.setId(44L);
        existingCards.setTitle("Cards");
        when(content.activities(LESSON_ID, ClassActivityType.FLASHCARDS)).thenReturn(List.of(existingCards));
        when(content.cardViews(44L)).thenReturn(List.of(new LessonResponses.KeyPhrase("你好", "nǐ hǎo", "hello")));
        editor.updateActivity(LESSON_ID, null, "FLASHCARDS", 44L, new ClassRequests.Activity(
                "FLASHCARDS", "Cards", null, null, List.of(new ClassRequests.Card("你好", "nǐ hǎo", "hello"))));

        Quiz quiz = quizFor(published, 88L);
        QuizQuestion existingQuestion = questionFor(quiz);
        existingQuestion.setQuestionType(QuizQuestionType.MULTIPLE_CHOICE);
        existingQuestion.setQuestionText("Prompt");
        existingQuestion.setPoints(2);
        existingQuestion.setCorrectAnswerText("A");
        existingQuestion.setAiDraft(false);
        QuizOption optA = new QuizOption();
        optA.setOptionText("A");
        optA.setCorrectOption(true);
        QuizOption optB = new QuizOption();
        optB.setOptionText("B");
        optB.setCorrectOption(false);
        when(quizQuestionRepository.findById(QUESTION_ID)).thenReturn(Optional.of(existingQuestion));
        when(quizOptionRepository.findInDisplayOrder(List.of(QUESTION_ID))).thenReturn(List.of(optA, optB));
        editor.updateQuestion(LESSON_ID, null, QUESTION_ID, validChoiceQuestion());

        verify(revisions, never()).createRevision(any());
    }

    /** Media-link validation for LISTEN_CHOOSE and MATCH_WORD_IMAGE rejects missing, non-HTTP, userinfo and bad ports. */
    @Test
    void mediaQuestionValidationRejectsMissingAndUnsafeLinks() {
        stubPassThroughSafety();
        List<QuizOptionRequest> options = List.of(
                new QuizOptionRequest("A", true, null), new QuizOptionRequest("B", false, null));

        assertHttpError(() -> quizEditor.validateQuestion(new QuizQuestionRequest(
                "LISTEN_CHOOSE", "Listen", null, 2, options, null, null, null, null, null, null)),
                400, "A listen-and-choose question needs an audio link.");

        assertHttpError(() -> quizEditor.validateQuestion(new QuizQuestionRequest(
                "MATCH_WORD_IMAGE", "Match", null, 2, options, null, null, null, null, null, null)),
                400, "A word and image question needs an image link.");

        for (String badLink : List.of("javascript:alert(1)", "https://user:pass@cdn.example/a.mp3", "https://cdn.example:0/a.mp3",
                "https://user@cdn.example", "https://cdn.example\\@other.example/a.mp3", "https://cdn.example/a b.mp3",
                "https:///a.mp3", "https://?a", "//cdn.example/a.mp3")) {
            assertHttpErrorContaining(() -> quizEditor.validateQuestion(new QuizQuestionRequest(
                    "LISTEN_CHOOSE", "Listen", null, 2, options, null, null, badLink, null, null, null)),
                    400, "Audio link must be a full http:// or https:// web address");
        }
        // Characters a browser keeps as they are in the address it shows.
        for (String link : List.of("https://cdn.example/tea[1].mp3", "http://cdn.example:8080?fit=1|2&size={w}", "HTTPS://cdn.example/茶^.mp3",
                "https://cdn.example/100%.mp3", "https://cdn.example/@tea.mp3#a:b")) {
            assertThat(quizEditor.validateQuestion(new QuizQuestionRequest(
                    "LISTEN_CHOOSE", "Listen", null, 2, options, null, null, link, null, null, null)).audioUrl()).isEqualTo(link);
        }
    }

    /** Editing a published question id after the revision's quiz diverged returns 409. */
    @Test
    void stalePublishedQuestionIdReturnsConflictWhenRevisionQuizDiverged() {
        Lesson published = lesson(ContentStatus.PUBLISHED);
        Lesson revision = new Lesson();
        revision.setId(50L);
        revision.setRevisionOf(published);
        Quiz publishedQuiz = quizFor(published, 88L);
        Quiz revisedQuiz = quizFor(revision, 99L);
        revisedQuiz.setRevisionSource(publishedQuiz);
        QuizQuestion publishedQuestion = questionFor(publishedQuiz);

        when(access.lockLesson(LESSON_ID))
                .thenReturn(new ClassAuthoringAccess.LockedLesson(classWith(ContentStatus.PUBLISHED), published));
        when(content.revisionOf(published)).thenReturn(Optional.of(revision));
        when(quizQuestionRepository.findById(QUESTION_ID)).thenReturn(Optional.of(publishedQuestion));
        when(content.quiz(50L)).thenReturn(Optional.of(revisedQuiz));
        when(content.questions(88L)).thenReturn(List.of(publishedQuestion));
        when(content.questions(99L)).thenReturn(List.of());
        when(revisionDiff.sameQuestions(List.of(publishedQuestion), List.of())).thenReturn(false);

        assertHttpError(() -> editor.keepQuestion(LESSON_ID, null, QUESTION_ID),
                409, "This quiz has changed. Reload the lesson before editing its questions.");
    }

    /** A complete lesson passes requireComplete (proving every negative rule test below is causal). */
    @Test
    void assemblerAllowsPublishingACompleteLesson() {
        Lesson draft = stubCompleteDraftLesson().draft();

        assertThat(realAssembler.requireComplete(draft).checklist().missing()).isEmpty();
    }

    /** Publishing is blocked when any key phrase or activity word is missing pinyin. */
    @Test
    void assemblerRejectsPublishingWhenKeyPhrasePinyinIsMissing() {
        CompleteLesson complete = stubCompleteDraftLesson();
        when(content.keyPhraseViews(LESSON_ID)).thenReturn(List.of(new LessonResponses.KeyPhrase("你好", "", "hello")));

        assertMissingPinyinRejected(complete.draft());
    }

    @Test
    void assemblerRejectsPublishingWhenFlashcardPinyinIsMissing() {
        CompleteLesson complete = stubCompleteDraftLesson();
        when(content.cardViews(complete.flashcard().getId()))
                .thenReturn(List.of(new LessonResponses.KeyPhrase("你好", "", "hello")));

        assertMissingPinyinRejected(complete.draft());
    }

    @Test
    void assemblerRejectsPublishingWhenTracingPinyinIsMissing() {
        CompleteLesson complete = stubCompleteDraftLesson();
        complete.tracing().setPinyin(" ");

        assertMissingPinyinRejected(complete.draft());
    }

    @Test
    void assemblerRejectsPublishingWhenMatchingPairPinyinIsMissing() {
        CompleteLesson complete = stubCompleteDraftLesson();
        when(content.matchPairs(complete.matching().getId())).thenReturn(List.of(
                new LessonResponses.KeyPhrase("你好", "", "hello"), new LessonResponses.KeyPhrase("再见", "zàijiàn", "goodbye")));

        assertMissingPinyinRejected(complete.draft());
    }

    @Test
    void onlyDistinctVisibleAnswersAreReadyForPublication() {
        assertThat(quizReadyWithAlternative("má", false)).isTrue();
        assertThat(quizReadyWithAlternative("ma\u0304", false)).isFalse();
        assertThat(quizReadyWithAlternative("\u200B", false)).isFalse();
        // A submitted quiz cannot be edited when republishing other lesson changes.
        assertThat(quizReadyWithAlternative("ma\u0304", true)).isTrue();
    }

    private static boolean quizReadyWithAlternative(String alternative, boolean locked) {
        var options = List.of(new AdminClassResponses.QuestionOption(1L, "mā", true, null),
                new AdminClassResponses.QuestionOption(2L, alternative, false, null));
        var question = new AdminClassResponses.Question(1L, 1, QuizQuestionType.MULTIPLE_CHOICE, "Prompt",
                2, "mā", null, null, null, null, options, false);
        var quiz = new AdminClassResponses.Quiz(1L, false, locked, false, Collections.nCopies(5, question));
        return new LessonEditorAssembler.EditorContent(null, List.of(), List.of(), quiz).checklist().quizReady();
    }

    @ParameterizedTest
    @ValueSource(ints = { 0, 1, 2 })
    void assemblerRejectsPublishingWhenMatchingHasFewerThanTwoDistinctChoices(int count) {
        CompleteLesson complete = stubCompleteDraftLesson();
        var pairs = List.of(new LessonResponses.KeyPhrase("你好", "nǐ hǎo", "hello"),
                new LessonResponses.KeyPhrase("您好", "nín hǎo", "Hello"));
        when(content.matchPairs(complete.matching().getId())).thenReturn(pairs.subList(0, count));

        assertHttpError(() -> realAssembler.requireComplete(complete.draft()), 400,
                "To publish, add a video, key phrases, all 3 activities and a 5-question quiz.");
    }

    @Test
    void assemblerRejectsPublishingWhenTracingActivityHasNoCharacters() {
        CompleteLesson complete = stubCompleteDraftLesson();
        complete.tracing().setTargetCharacter("");
        complete.tracing().setPinyin("");
        complete.tracing().setMeaning("");

        assertHttpError(() -> realAssembler.requireComplete(complete.draft()), 400,
                "To publish, add a video, key phrases, all 3 activities and a 5-question quiz.");
    }

    private record CompleteLesson(Lesson draft, Flashcard flashcard, TracingExercise tracing, MatchingGame matching) {
    }

    private CompleteLesson stubCompleteDraftLesson() {
        Lesson draft = lesson(ContentStatus.DRAFT);
        RecordedLessonVideo video = new RecordedLessonVideo();
        video.setTitle("Intro");
        when(content.video(LESSON_ID)).thenReturn(Optional.of(video));

        Flashcard flashcard = new Flashcard();
        flashcard.setId(1L);
        TracingExercise tracing = new TracingExercise();
        tracing.setId(2L);
        tracing.setTargetCharacter("好");
        tracing.setPinyin("hǎo");
        tracing.setMeaning("good");
        MatchingGame matching = new MatchingGame();
        matching.setId(3L);
        when(content.activities(LESSON_ID)).thenReturn(List.of(flashcard, tracing, matching));
        Quiz quiz = quizFor(draft, 10L);
        when(content.quiz(LESSON_ID)).thenReturn(Optional.of(quiz));
        when(revisionDiff.questionsLocked(quiz)).thenReturn(true);

        var validPhrase = new LessonResponses.KeyPhrase("你好", "nǐ hǎo", "hello");
        when(content.keyPhraseViews(LESSON_ID)).thenReturn(List.of(validPhrase));
        when(content.cardViews(flashcard.getId())).thenReturn(List.of(validPhrase));
        when(content.matchPairs(matching.getId())).thenReturn(List.of(validPhrase,
                new LessonResponses.KeyPhrase("再见", "zàijiàn", "goodbye")));
        return new CompleteLesson(draft, flashcard, tracing, matching);
    }

    private Lesson stubPublishedLesson() {
        return stubPublishedLesson(classWith(ContentStatus.PUBLISHED));
    }

    private Lesson stubPublishedLesson(CoursePackage coursePackage) {
        Lesson published = lesson(ContentStatus.PUBLISHED);
        when(access.lockLesson(LESSON_ID)).thenReturn(new ClassAuthoringAccess.LockedLesson(coursePackage, published));
        when(content.revisionOf(published)).thenReturn(Optional.empty());
        return published;
    }

    private void stubPassThroughSafety() {
        when(safety.requireSafeText(any(), anyInt(), any())).thenAnswer(invocation -> invocation.getArgument(0));
    }

    private void assertMissingPinyinRejected(Lesson draft) {
        assertHttpError(() -> realAssembler.requireComplete(draft), 400, "Add pinyin to every new word before you publish.");
    }

    private static Lesson lesson(ContentStatus status) {
        Lesson lesson = new Lesson();
        lesson.setId(LESSON_ID);
        lesson.setContentStatus(status);
        return lesson;
    }

    private static Quiz quizFor(Lesson lesson, long quizId) {
        Quiz quiz = new Quiz();
        quiz.setId(quizId);
        quiz.setLesson(lesson);
        return quiz;
    }

    private static QuizQuestion questionFor(Quiz quiz) {
        QuizQuestion question = new QuizQuestion();
        question.setId(QUESTION_ID);
        question.setQuiz(quiz);
        return question;
    }

    private static QuizQuestionRequest validChoiceQuestion() {
        return new QuizQuestionRequest(
                "MULTIPLE_CHOICE", "Prompt", null, 2,
                List.of(new QuizOptionRequest("A", true, null), new QuizOptionRequest("B", false, null)),
                null, null, null, null, null, null);
    }

    private static CoursePackage classWith(ContentStatus status) {
        CoursePackage coursePackage = new CoursePackage();
        coursePackage.setContentStatus(status);
        return coursePackage;
    }
}
