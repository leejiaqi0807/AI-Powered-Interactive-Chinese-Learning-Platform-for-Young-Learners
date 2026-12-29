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
import tools.jackson.databind.ObjectMapper;

import jakarta.persistence.EntityManager;

/** Rules of the admin lesson editor checked before anything is copied or stored, and what a lesson needs to be published. */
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
    private final LessonEditorService editor = editorWith(mock(LessonEditorAssembler.class));
    private final LessonEditorAssembler realAssembler = new LessonEditorAssembler(
            content, revisionDiff, quizOptionRepository, new UploadProperties());
    private final User adminUser = userWithRoles(9L, RoleName.ADMIN);
    private final SecurityUserDetails admin = new SecurityUserDetails(adminUser, true, "session-1");

    private LessonEditorService editorWith(LessonEditorAssembler assembler) {
        return new LessonEditorService(access, content, revisions, revisionDiff, assembler, activityEditor, quizEditor,
                mock(LessonKeyPhraseRepository.class), mock(RecordedLessonVideoRepository.class), fileStorage, safety,
                mock(LearnerNotifications.class), new TransactionRunner(mock(PlatformTransactionManager.class)),
                new OperationReceipts(mock(OperationReceiptRepository.class), new ObjectMapper()));
    }

    /** Checks that an invalid title is rejected before locking or touching storage. */
    @Test
    void aRefusedVideoTitleStoresNoFile() {
        when(safety.requireSafeText(any(), anyInt(), any()))
                .thenThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "Title is required."));
        MockMultipartFile file = new MockMultipartFile("file", "lesson.mp4", "video/mp4", new byte[] { 1, 2, 3 });

        assertHttpError(() -> editor.saveVideo(admin, null, LESSON_ID, null, "Unsafe title", 30, file),
                400, "Title is required.");
        verifyNoInteractions(fileStorage, access, revisions);
    }

    /** A published lesson with its quiz and no working copy yet: refused before a working copy is built. */
    @Test
    void aSecondQuizIsRefusedBeforeAPublishedLessonIsCopied() {
        stubPublishedLesson();
        when(quizRepository.existsByLessonId(LESSON_ID)).thenReturn(true);

        assertHttpError(() -> editor.addQuiz(admin, null, LESSON_ID, null, new ClassRequests.QuizSettings(false)),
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

    /** Activities a learner could not play are rejected before cloning a published lesson. */
    @Test
    void invalidActivityInputIsRefusedBeforeAPublishedLessonIsCopied() {
        stubPublishedLesson();
        stubPassThroughSafety();

        assertActivityRefused("A matching activity needs at least 2 pairs.", new ClassRequests.Activity(
                "MATCHING", "Match", null, List.of(new ClassRequests.MatchPair("你好", "nǐ hǎo", "hello")), null));
        assertActivityRefused("Each meaning can only be used once.", new ClassRequests.Activity("MATCHING", "Match", null,
                List.of(new ClassRequests.MatchPair("妈妈", "māma", "ＡＢ"), new ClassRequests.MatchPair("爸爸", "bàba", "a b")), null));
        assertActivityRefused("Choose flashcards or the lesson’s key phrases.",
                new ClassRequests.Activity("FLASHCARDS", "Cards", null, null, null));
        verify(revisions, never()).createRevision(any());
    }

    private void assertActivityRefused(String message, ClassRequests.Activity activity) {
        assertHttpError(() -> editor.addActivity(admin, null, LESSON_ID, null, activity), 400, message);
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
        when(content.questionCount(88L)).thenReturn(5);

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
        when(content.questionCount(88L)).thenReturn(2);
        when(quizQuestionRepository.findById(QUESTION_ID)).thenReturn(Optional.of(question));
        stubPassThroughSafety();

        QuizQuestionRequest duplicateOptions = new QuizQuestionRequest(
                "MULTIPLE_CHOICE", "Prompt", null, 2,
                List.of(new QuizOptionRequest("Same", true, null), new QuizOptionRequest("Same", false, null)),
                null, null, null, null, null, null);
        assertHttpError(() -> editor.addQuestion(admin, null, LESSON_ID, null, 88L, duplicateOptions),
                400, "The answers of a question must all be different.");
        assertHttpError(() -> editor.updateQuestion(admin, LESSON_ID, null, QUESTION_ID, duplicateOptions),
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

        assertHttpErrorContaining(() -> editor.updateQuestion(admin, LESSON_ID, null, QUESTION_ID, validChoiceQuestion()),
                400, "submitted attempts");
        assertHttpErrorContaining(() -> editor.keepQuestion(admin, LESSON_ID, null, QUESTION_ID), 400, "submitted attempts");
        assertHttpErrorContaining(() -> editor.deleteQuestion(admin, LESSON_ID, null, QUESTION_ID), 400, "submitted attempts");
        verify(revisions, never()).createRevision(any());
    }

    /** Draft lessons preserve 409/404 status-code precedence ahead of 400 payload validation. */
    @Test
    void draftLessonsPreserveConflictAndNotFoundPrecedenceBeforePayloadValidation() {
        Lesson draft = lesson(ContentStatus.DRAFT);
        when(access.lockLesson(LESSON_ID))
                .thenReturn(new ClassAuthoringAccess.LockedLesson(classWith(ContentStatus.DRAFT), draft));
        when(content.activities(LESSON_ID, ClassActivityType.FLASHCARDS)).thenReturn(List.of(new Flashcard()));
        when(safety.requireSafeText(any(), anyInt(), any()))
                .thenThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsafe text"));

        ClassRequests.Activity invalidActivity = new ClassRequests.Activity("FLASHCARDS", "", null, null, null);
        assertHttpError(() -> editor.addActivity(admin, null, LESSON_ID, null, invalidActivity), 409);
        assertHttpError(() -> editor.updateActivity(admin, LESSON_ID, null, "FLASHCARDS", 999L, invalidActivity), 404);
    }

    /** An archived class is read-only: nothing is copied or stored. */
    @Test
    void aLessonOfAnArchivedClassIsNotEdited() {
        Lesson lesson = lesson(ContentStatus.PUBLISHED);
        when(access.lockLesson(LESSON_ID))
                .thenReturn(new ClassAuthoringAccess.LockedLesson(classWith(ContentStatus.ARCHIVED), lesson));

        assertHttpError(() -> editor.addQuiz(admin, null, LESSON_ID, null, new ClassRequests.QuizSettings(false)),
                409, "Restore the class before you edit it.");
        verify(revisions, never()).createRevision(any());
    }

    /** saveContent refuses an archived lesson with 409 before it looks at the new unit or the texts. */
    @Test
    void saveContentPreservesArchivedPrecedenceBeforeUnitMoveAndSafetyValidation() {
        when(access.lockLesson(LESSON_ID)).thenReturn(new ClassAuthoringAccess.LockedLesson(
                classWith(ContentStatus.PUBLISHED), lesson(ContentStatus.ARCHIVED)));

        ClassRequests.LessonContent request = new ClassRequests.LessonContent("", 999L, List.of());
        assertHttpError(() -> editor.saveContent(admin, LESSON_ID, null, request),
                409, "Restore the lesson before you edit it.");
        verifyNoInteractions(content, safety);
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
        when(access.lockAdmin(admin)).thenReturn(adminUser);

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

        editor.removeVideo(admin, LESSON_ID, null);

        Flashcard existingCards = new Flashcard();
        existingCards.setId(44L);
        existingCards.setTitle("Cards");
        when(content.activities(LESSON_ID, ClassActivityType.FLASHCARDS)).thenReturn(List.of(existingCards));
        when(content.cardViews(44L)).thenReturn(List.of(new LessonResponses.KeyPhrase("你好", "nǐ hǎo", "hello")));
        editor.updateActivity(admin, LESSON_ID, null, "FLASHCARDS", 44L, new ClassRequests.Activity(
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
        editor.updateQuestion(admin, LESSON_ID, null, QUESTION_ID, validChoiceQuestion());

        verify(revisions, never()).createRevision(any());
    }

    @Test
    void draftEditsReuseTheValidatedActivityAndQuiz() {
        Lesson draft = lesson(ContentStatus.DRAFT);
        when(access.lockLesson(LESSON_ID)).thenReturn(
                new ClassAuthoringAccess.LockedLesson(classWith(ContentStatus.DRAFT), draft));
        stubPassThroughSafety();
        Flashcard cards = new Flashcard();
        cards.setId(44L);
        when(content.activities(LESSON_ID, ClassActivityType.FLASHCARDS)).thenReturn(List.of(cards));
        Quiz quiz = quizFor(draft, 88L);
        when(content.quiz(LESSON_ID)).thenReturn(Optional.of(quiz));

        editor.updateActivity(admin, LESSON_ID, null, "FLASHCARDS", 44L, new ClassRequests.Activity(
                "FLASHCARDS", "New cards", null, null, List.of()));
        editor.updateQuiz(admin, LESSON_ID, null, 88L, new ClassRequests.QuizSettings(true));

        assertThat(cards.getTitle()).isEqualTo("New cards");
        assertThat(quiz.isHintsAllowed()).isTrue();
        verify(content).activities(LESSON_ID, ClassActivityType.FLASHCARDS);
        verify(content).quiz(LESSON_ID);
        verify(revisions, never()).createRevision(any());
    }

    @Test
    void firstQuizEditChangesOnlyTheNewWorkingCopy() {
        Lesson published = stubPublishedLesson();
        Quiz original = quizFor(published, 88L);
        when(content.quiz(LESSON_ID)).thenReturn(Optional.of(original));
        Lesson revision = lesson(ContentStatus.DRAFT);
        revision.setId(LESSON_ID + 1);
        revision.setRevisionOf(published);
        Quiz copy = quizFor(revision, 89L);
        copy.setRevisionSource(original);
        when(revisions.createRevision(published)).thenReturn(revision);
        when(content.quiz(revision.getId())).thenReturn(Optional.of(copy));
        when(revisionDiff.hasChanges(revision)).thenReturn(true);

        editor.updateQuiz(admin, LESSON_ID, null, 88L, new ClassRequests.QuizSettings(true));

        assertThat(original.isHintsAllowed()).isFalse();
        assertThat(copy.isHintsAllowed()).isTrue();
    }

    @Test
    void aListeningOrPictureQuestionNeedsItsLink() {
        stubPassThroughSafety();

        assertHttpError(() -> quizEditor.validateQuestion(choiceQuestion("LISTEN_CHOOSE", null)),
                400, "A listen-and-choose question needs an audio link.");
        assertHttpError(() -> quizEditor.validateQuestion(choiceQuestion("MATCH_WORD_IMAGE", null)),
                400, "A word-and-picture question needs a picture link.");
    }

    /** Another scheme, a user name or password, a port that does not exist, a space or backslash, or no host. */
    @ParameterizedTest
    @ValueSource(strings = {"javascript:alert(1)", "https://user:pass@cdn.example/a.mp3", "https://cdn.example:0/a.mp3",
            "https://user@cdn.example", "https://cdn.example\\@other.example/a.mp3", "https://cdn.example/a b.mp3",
            "https:///a.mp3", "https://?a", "//cdn.example/a.mp3"})
    void aMediaLinkThatIsNoPlainWebAddressIsRefused(String link) {
        stubPassThroughSafety();

        assertHttpError(() -> quizEditor.validateQuestion(choiceQuestion("LISTEN_CHOOSE", link)), 400,
                "Audio link must be a full http:// or https:// web address without a user name or password.");
    }

    /** Characters a browser keeps as they are in the address it shows. */
    @ParameterizedTest
    @ValueSource(strings = {"https://cdn.example/tea[1].mp3", "http://cdn.example:8080?fit=1|2&size={w}", "HTTPS://cdn.example/茶^.mp3",
            "https://cdn.example/100%.mp3", "https://cdn.example/@tea.mp3#a:b"})
    void aMediaLinkCopiedFromABrowserIsKeptAsItIs(String link) {
        stubPassThroughSafety();

        assertThat(quizEditor.validateQuestion(choiceQuestion("LISTEN_CHOOSE", link)).audioUrl()).isEqualTo(link);
    }

    @Test
    void aQuestionOfAnotherLessonIsNotFound() {
        stubPublishedLesson();
        Lesson other = lesson(ContentStatus.PUBLISHED);
        other.setId(LESSON_ID + 1);
        when(quizQuestionRepository.findById(QUESTION_ID)).thenReturn(Optional.of(questionFor(quizFor(other, 88L))));

        assertHttpError(() -> editor.keepQuestion(admin, LESSON_ID, null, QUESTION_ID),
                404, "Requested quiz question was not found.");
        verify(revisions, never()).createRevision(any());
    }

    /** A complete lesson passes requireComplete (proving every negative rule test below is causal). */
    @Test
    void assemblerAllowsPublishingACompleteLesson() {
        Lesson draft = stubCompleteDraftLesson().draft();

        var parts = realAssembler.requireComplete(content.steps(draft));

        assertThat(parts.checklist().missing()).isEmpty();
        assertThat(parts.quiz().questionsLocked()).isFalse();
        assertThat(parts.quiz().questions()).extracting(AdminClassResponses.Question::correctAnswerText)
                .containsExactly("你", "好", "再", "见", "谢");
    }

    @Test
    void firstPublicationRequiresFiveAnsweredAndReviewedQuestions() {
        CompleteLesson complete = stubCompleteDraftLesson();
        var steps = content.steps(complete.draft());
        long quizId = complete.quiz().getId();
        var questions = content.questions(quizId);

        when(content.questions(quizId)).thenReturn(questions.subList(0, 4));
        assertHttpErrorContaining(() -> realAssembler.requireComplete(steps), 400, "5-question quiz");

        when(content.questions(quizId)).thenReturn(questions);
        QuizQuestion last = questions.getLast();
        last.setCorrectAnswerText(" ");
        assertHttpErrorContaining(() -> realAssembler.requireComplete(steps), 400, "5-question quiz");

        last.setCorrectAnswerText("谢");
        last.setAiDraft(true);
        assertHttpErrorContaining(() -> realAssembler.requireComplete(steps), 400, "AI-drafted quiz questions");

        last.setAiDraft(false);
        assertThat(realAssembler.requireComplete(steps).checklist().missing()).isEmpty();
    }

    @Test
    void firstPublicationUsesTheStepsCheckedUnderTheClassLock() {
        CompleteLesson complete = stubCompleteDraftLesson();
        Lesson draft = complete.draft();
        draft.setModule(new LearningModule());
        when(access.lockLesson(LESSON_ID)).thenReturn(new ClassAuthoringAccess.LockedLesson(
                classWith(ContentStatus.DRAFT), draft));

        var published = editorWith(realAssembler).publish(admin, LESSON_ID, null);

        assertThat(published.status()).isEqualTo(ContentStatus.PUBLISHED);
        assertThat(published.checklist().missing()).isEmpty();
        assertThat(published.quiz().questionsLocked()).isFalse();
        assertThat(published.quiz().questions()).hasSize(5).noneMatch(AdminClassResponses.Question::aiDraft);
        assertThat(complete.flashcard().getContentStatus()).isEqualTo(ContentStatus.PUBLISHED);
        assertThat(complete.tracing().getContentStatus()).isEqualTo(ContentStatus.PUBLISHED);
        assertThat(complete.matching().getContentStatus()).isEqualTo(ContentStatus.PUBLISHED);
        assertThat(complete.quiz().getContentStatus()).isEqualTo(ContentStatus.PUBLISHED);
        verify(content).activities(LESSON_ID);
        verify(content).quiz(LESSON_ID);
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

        assertHttpError(() -> realAssembler.requireComplete(content.steps(complete.draft())), 400,
                "To publish, add a video, key phrases, all 3 activities and a 5-question quiz.");
    }

    @Test
    void assemblerRejectsPublishingWhenTracingActivityHasNoCharacters() {
        CompleteLesson complete = stubCompleteDraftLesson();
        complete.tracing().setTargetCharacter("");
        complete.tracing().setPinyin("");
        complete.tracing().setMeaning("");

        assertHttpError(() -> realAssembler.requireComplete(content.steps(complete.draft())), 400,
                "To publish, add a video, key phrases, all 3 activities and a 5-question quiz.");
    }

    private record CompleteLesson(Lesson draft, Flashcard flashcard, TracingExercise tracing, MatchingGame matching, Quiz quiz) {
    }

    private CompleteLesson stubCompleteDraftLesson() {
        Lesson draft = lesson(ContentStatus.DRAFT);
        when(content.steps(draft)).thenCallRealMethod();
        when(content.video(LESSON_ID)).thenReturn(Optional.of(new RecordedLessonVideo()));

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
        when(revisionDiff.questionsLocked(quiz)).thenReturn(false);
        when(content.questions(quiz.getId())).thenReturn(List.of(
                fillBlank(quiz, 1, "___好 (hello)", "你"),
                fillBlank(quiz, 2, "你___ (hello)", "好"),
                fillBlank(quiz, 3, "___见 (goodbye)", "再"),
                fillBlank(quiz, 4, "再___ (goodbye)", "见"),
                fillBlank(quiz, 5, "谢___ (thanks)", "谢")));

        var validPhrase = new LessonResponses.KeyPhrase("你好", "nǐ hǎo", "hello");
        when(content.keyPhraseViews(LESSON_ID)).thenReturn(List.of(validPhrase));
        when(content.cardViews(flashcard.getId())).thenReturn(List.of(validPhrase));
        when(content.matchPairs(matching.getId())).thenReturn(List.of(validPhrase,
                new LessonResponses.KeyPhrase("再见", "zàijiàn", "goodbye")));
        return new CompleteLesson(draft, flashcard, tracing, matching, quiz);
    }

    private static QuizQuestion fillBlank(Quiz quiz, int position, String prompt, String answer) {
        QuizQuestion question = new QuizQuestion();
        question.setQuiz(quiz);
        question.setId(QUESTION_ID + position - 1);
        question.setSortOrder(position);
        question.setQuestionType(QuizQuestionType.FILL_BLANK);
        question.setQuestionText(prompt);
        question.setCorrectAnswerText(answer);
        question.setPoints(1);
        return question;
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
        assertHttpError(() -> realAssembler.requireComplete(content.steps(draft)), 400,
                "Add pinyin to every new word before you publish.");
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
        return choiceQuestion("MULTIPLE_CHOICE", null);
    }

    private static QuizQuestionRequest choiceQuestion(String type, String audioUrl) {
        return new QuizQuestionRequest(type, "Prompt", null, 2,
                List.of(new QuizOptionRequest("A", true, null), new QuizOptionRequest("B", false, null)),
                null, null, audioUrl, null, null, null);
    }

    private static CoursePackage classWith(ContentStatus status) {
        CoursePackage coursePackage = new CoursePackage();
        coursePackage.setContentStatus(status);
        return coursePackage;
    }
}
