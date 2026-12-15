package com.example.aichinese.service.classes;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.UploadedFile;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.repository.FlashcardItemRepository;
import com.example.aichinese.repository.LessonKeyPhraseRepository;
import com.example.aichinese.repository.LessonRepository;
import com.example.aichinese.repository.MatchingGameItemRepository;
import com.example.aichinese.repository.QuizAttemptAnswerRepository;
import com.example.aichinese.repository.QuizOptionRepository;
import com.example.aichinese.repository.QuizQuestionRepository;
import com.example.aichinese.repository.QuizRepository;
import com.example.aichinese.repository.RecordedLessonVideoRepository;
import com.example.aichinese.repository.VideoProgressRepository;
import com.example.aichinese.service.FileStorageService;
import com.example.aichinese.service.classes.ClassContentSupport.ActivityKey;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import lombok.RequiredArgsConstructor;

/**
 * Unpublished changes of a published lesson: learners keep the published lesson while an admin edits a working copy (a
 * lesson row with {@code revision_of_lesson_id}). The copy holds its own key phrases, video, activities and quiz.
 * Each copied part remembers the published part it came from ({@code revision_source_id}). Publishing applies the copy
 * to the published lesson part by part, so learners keep their completions, video progress and quiz attempts, then
 * deletes the copy. The questions of a quiz with a submitted attempt are never replaced (the editor locks them, and
 * publishing takes a write lock on the quiz row to serialize with in-flight learner submits); changed questions of any
 * other quiz replace the published ones, and answers saved in attempts still open go with them. A working copy only
 * adds or edits activities and the quiz.
 */
@Service
@RequiredArgsConstructor
public class LessonRevisionService {

    private final ClassContentSupport content;
    private final LessonRevisionDiff diff;
    private final LessonRepository lessonRepository;
    private final LessonKeyPhraseRepository keyPhraseRepository;
    private final RecordedLessonVideoRepository videoRepository;
    private final EntityManager entityManager;
    private final FlashcardItemRepository flashcardItemRepository;
    private final MatchingGameItemRepository matchingGameItemRepository;
    private final QuizRepository quizRepository;
    private final QuizQuestionRepository quizQuestionRepository;
    private final QuizOptionRepository quizOptionRepository;
    private final QuizAttemptAnswerRepository quizAttemptAnswerRepository;
    private final VideoProgressRepository videoProgressRepository;
    private final FileStorageService fileStorage;

    /** Creates the first working copy of a published lesson under the editor's class lock. */
    @Transactional
    Lesson createRevision(Lesson lesson) {
        Lesson revision = new Lesson();
        revision.setRevisionOf(lesson);
        revision.setModule(lesson.getModule());
        revision.setUnitPosition(lesson.getUnitPosition());
        revision.setTitle(lesson.getTitle());
        revision.setContentStatus(ContentStatus.DRAFT);
        Lesson saved = lessonRepository.save(revision);

        keyPhraseRepository.copyTo(lesson.getId(), saved.getId(), saved.getCreatedAt());
        content.video(lesson.getId()).ifPresent(video -> copyVideo(video, saved));
        for (LessonActivity activity : content.activities(lesson.getId())) {
            copyActivityToRevision(activity, saved);
        }
        content.quiz(lesson.getId()).ifPresent(quiz -> copyQuizToRevision(quiz, saved));
        return saved;
    }

    /** The copy carries the questions, the hint setting and the name. */
    private void copyQuizToRevision(Quiz quiz, Lesson revision) {
        Quiz copy = new Quiz();
        copy.setLesson(revision);
        copy.setTitle(quiz.getTitle());
        copy.setHintsAllowed(quiz.isHintsAllowed());
        copy.setRevisionSource(quiz);
        copy.setContentStatus(ContentStatus.DRAFT);
        Quiz saved = quizRepository.save(copy);
        for (QuizQuestion question : content.questions(quiz.getId())) {
            copyQuestion(question, saved);
        }
    }

    private void copyQuestion(QuizQuestion question, Quiz quiz) {
        QuizQuestion copy = new QuizQuestion();
        copy.setQuiz(quiz);
        copy.setQuestionType(question.getQuestionType());
        copy.setQuestionText(question.getQuestionText());
        copy.setCorrectAnswerText(question.getCorrectAnswerText());
        copy.setExplanation(question.getExplanation());
        copy.setHint(question.getHint());
        copy.setAudioUrl(question.getAudioUrl());
        copy.setImageUrl(question.getImageUrl());
        copy.setPoints(question.getPoints());
        copy.setSortOrder(question.getSortOrder());
        copy.setAiDraft(question.isAiDraft());
        QuizQuestion saved = quizQuestionRepository.save(copy);
        quizOptionRepository.copyTo(question.getId(), saved.getId(), saved.getCreatedAt());
    }

    /** A draft copy of {@code activity} (with its matching pairs or flashcards) in the working copy. */
    private void copyActivityToRevision(LessonActivity activity, Lesson revision) {
        switch (activity) {
            case Flashcard source -> {
                Flashcard copy = new Flashcard();
                copy.setRevisionSource(source);
                persistActivityCopy(source, copy, revision);
                flashcardItemRepository.copyTo(source.getId(), copy.getId(), copy.getCreatedAt());
            }
            case MatchingGame source -> {
                MatchingGame copy = new MatchingGame();
                copy.setRevisionSource(source);
                persistActivityCopy(source, copy, revision);
                matchingGameItemRepository.copyTo(source.getId(), copy.getId(), copy.getCreatedAt());
            }
            case TracingExercise source -> {
                TracingExercise copy = new TracingExercise();
                copy.setRevisionSource(source);
                persistActivityCopy(source, copy, revision);
            }
            default -> throw new IllegalStateException("Unknown lesson activity " + activity);
        }
    }

    private void persistActivityCopy(LessonActivity source, LessonActivity copy, Lesson revision) {
        copyActivity(source, copy);
        copy.setLesson(revision);
        copy.setContentStatus(ContentStatus.DRAFT);
        entityManager.persist(copy);
    }

    /** A lesson published for the first time: it and its parts go live. */
    @Transactional
    public void publishNewLesson(Lesson lesson) {
        lesson.setContentStatus(ContentStatus.PUBLISHED);
        for (LessonActivity activity : content.activities(lesson.getId())) {
            activity.setContentStatus(ContentStatus.PUBLISHED);
        }
        content.quiz(lesson.getId()).ifPresent(quiz -> quiz.setContentStatus(ContentStatus.PUBLISHED));
    }

    /**
     * Publishes the unpublished changes of a lesson: applies its working copy to it, then deletes the copy.
     * Returns {@code true} when at least one learner-visible change was applied.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public boolean applyRevision(Lesson revision) {
        Lesson lesson = revision.getRevisionOf();
        boolean changed = LessonRevisionDiff.detailsChanged(lesson, revision);
        lesson.setTitle(revision.getTitle());

        var phrases = content.keyPhraseViewsByLesson(List.of(lesson.getId(), revision.getId()));
        if (!Objects.equals(phrases.get(lesson.getId()), phrases.get(revision.getId()))) {
            changed = true;
            keyPhraseRepository.deleteByLessonId(lesson.getId());
            keyPhraseRepository.copyTo(revision.getId(), lesson.getId(), LocalDateTime.now());
        }
        changed |= applyVideo(revision, lesson);
        changed |= applyActivities(revision, lesson);
        changed |= applyQuiz(revision, lesson);
        entityManager.flush();
        if (changed) {
            lesson.setUpdatedAt(LocalDateTime.now());
        }

        deleteLessonTree(revision);
        return changed;
    }

    /** A replacement must take the active slot only after the previous video has released it. */
    private boolean applyVideo(Lesson revision, Lesson lesson) {
        var videos = content.videoByLesson(List.of(lesson.getId(), revision.getId()));
        RecordedLessonVideo live = videos.get(lesson.getId());
        RecordedLessonVideo replacement = videos.get(revision.getId());
        if (!LessonRevisionDiff.videoChanged(live, replacement)) {
            return false;
        }
        if (live != null) {
            // Serialize retirement with a learner marking the video watched.
            entityManager.lock(live, LockModeType.PESSIMISTIC_WRITE);
            if (videoProgressRepository.existsByRecordedVideoId(live.getId())) {
                live.setActive(false);
                videoRepository.flush();
            } else {
                UploadedFile file = live.getUploadedFile();
                videoRepository.delete(live);
                videoRepository.flush();
                if (file != null) {
                    fileStorage.deleteUnusedRecordedVideo(file);
                }
            }
        }
        if (replacement != null) {
            replacement.setLesson(lesson);
        }
        return true;
    }

    private boolean applyActivities(Lesson revision, Lesson lesson) {
        Map<ActivityKey, LessonActivity> sources = LessonRevisionDiff.indexActivities(content.activities(lesson.getId()));
        boolean changed = false;
        for (LessonActivity copy : content.activities(revision.getId())) {
            LessonActivity source = LessonRevisionDiff.sourceOf(copy, sources);
            if (source != null) {
                boolean metaOrTracingChanged = LessonRevisionDiff.activityMetaOrTracingChanged(source, copy);
                copyActivity(copy, source);
                boolean itemsChanged = switch (copy) {
                    case MatchingGame game -> replaceMatchingItems((MatchingGame) source, game);
                    case Flashcard flashcards -> replaceFlashcardItems((Flashcard) source, flashcards);
                    default -> false;
                };
                changed |= metaOrTracingChanged || itemsChanged;
            } else {
                copy.setLesson(lesson);
                copy.setContentStatus(ContentStatus.PUBLISHED);
                changed = true;
            }
        }
        return changed;
    }

    private boolean replaceMatchingItems(MatchingGame source, MatchingGame copy) {
        var pairs = content.matchPairsByGame(List.of(source.getId(), copy.getId()));
        if (Objects.equals(pairs.get(source.getId()), pairs.get(copy.getId()))) {
            return false;
        }
        matchingGameItemRepository.deleteByMatchingGameId(source.getId());
        matchingGameItemRepository.copyTo(copy.getId(), source.getId(), LocalDateTime.now());
        return true;
    }

    private boolean replaceFlashcardItems(Flashcard source, Flashcard copy) {
        var cards = content.cardViewsByFlashcard(List.of(source.getId(), copy.getId()));
        if (Objects.equals(cards.get(source.getId()), cards.get(copy.getId()))) {
            return false;
        }
        flashcardItemRepository.deleteByFlashcardId(source.getId());
        flashcardItemRepository.copyTo(copy.getId(), source.getId(), LocalDateTime.now());
        return true;
    }

    private boolean applyQuiz(Lesson revision, Lesson lesson) {
        var quizzes = content.quizByLesson(List.of(lesson.getId(), revision.getId()));
        Quiz copy = quizzes.get(revision.getId());
        if (copy == null) {
            return false;
        }
        Quiz source = quizzes.get(lesson.getId());
        if (source == null) {
            copy.setLesson(lesson);
            copy.setContentStatus(ContentStatus.PUBLISHED);
            return true;
        }
        if (!source.getId().equals(copy.getRevisionSourceId())) {
            throw new IllegalStateException("The working copy must reference the published quiz.");
        }
        boolean changed = false;
        if (!diff.questionsLocked(source)) {
            List<QuizQuestion> sourceQuestions = content.questions(source.getId());
            List<QuizQuestion> copyQuestions = content.questions(copy.getId());
            if (!diff.sameQuestions(sourceQuestions, copyQuestions)) {
                // Serialize question replacement with in-flight learner submits (which take PESSIMISTIC_READ on the quiz).
                entityManager.lock(source, LockModeType.PESSIMISTIC_WRITE);
                if (!diff.questionsLocked(source)) {
                    replaceQuestions(source, sourceQuestions, copyQuestions);
                    changed = true;
                }
            }
        }
        // The hint setting is not a question: it is applied to a quiz learners have taken too.
        if (source.isHintsAllowed() != copy.isHintsAllowed()) {
            source.setHintsAllowed(copy.isHintsAllowed());
            changed = true;
        }
        return changed;
    }

    /**
     * Replaces the questions of a quiz without a submitted attempt while holding {@link LockModeType#PESSIMISTIC_WRITE}
     * on {@code source}; any answers saved in attempts still open go with the old questions.
     */
    private void replaceQuestions(Quiz source, List<QuizQuestion> sourceQuestions, List<QuizQuestion> copyQuestions) {
        quizAttemptAnswerRepository.deleteUnsubmittedByQuizId(source.getId());
        deleteQuestions(sourceQuestions);
        for (QuizQuestion question : copyQuestions) {
            question.setQuiz(source);
        }
    }

    /**
     * Deletes a lesson that learners never saw (a working copy, or a draft of a deleted class) with every part of it.
     * Quizzes and activities that were moved to another lesson are no longer found here.
     */
    @Transactional
    public void deleteLessonTree(Lesson lesson) {
        keyPhraseRepository.deleteByLessonId(lesson.getId());
        removeDraftVideos(lesson);
        for (LessonActivity activity : content.activities(lesson.getId())) {
            deleteActivity(activity);
        }
        content.quiz(lesson.getId()).ifPresent(quiz -> {
            deleteQuestions(content.questions(quiz.getId()));
            quizRepository.delete(quiz);
        });
        lessonRepository.flush();
        lessonRepository.delete(lesson);
    }

    /** Edits affect an unpublished draft or working copy. Published video rows retain their learner progress. */
    void removeDraftVideos(Lesson draft) {
        List<RecordedLessonVideo> videos = videoRepository.findByLessonId(draft.getId());
        List<UploadedFile> files = videos.stream().map(RecordedLessonVideo::getUploadedFile)
                .filter(Objects::nonNull).distinct().toList();
        videoRepository.deleteAll(videos);
        if (!videos.isEmpty()) {
            videoRepository.flush();
        }
        files.forEach(fileStorage::deleteUnusedRecordedVideo);
    }

    private void deleteQuestions(List<QuizQuestion> questions) {
        if (!questions.isEmpty()) {
            quizOptionRepository.deleteByQuestionIdIn(questions.stream().map(QuizQuestion::getId).toList());
            quizQuestionRepository.deleteAll(questions);
            quizQuestionRepository.flush();
        }
    }

    private void copyVideo(RecordedLessonVideo video, Lesson revision) {
        RecordedLessonVideo copy = new RecordedLessonVideo();
        copy.setLesson(revision);
        copy.setRevisionSource(video);
        copy.setUploadedFile(video.getUploadedFile());
        copy.setSourceType(video.getSourceType());
        copy.setTitle(video.getTitle());
        copy.setExternalVideoUrl(video.getExternalVideoUrl());
        copy.setDurationSeconds(video.getDurationSeconds());
        videoRepository.save(copy);
    }

    /** Copies the content of an activity (not its id, lesson, status or revision link). */
    private static void copyActivity(LessonActivity from, LessonActivity to) {
        to.setTitle(from.getTitle());
        to.setCreatedByUser(from.getCreatedByUser());
        if (from instanceof TracingExercise tracing && to instanceof TracingExercise copy) {
            copy.setTargetCharacter(tracing.getTargetCharacter());
            copy.setPinyin(tracing.getPinyin());
            copy.setMeaning(tracing.getMeaning());
        }
    }

    private void deleteActivity(LessonActivity activity) {
        if (activity instanceof Flashcard) {
            flashcardItemRepository.deleteByFlashcardId(activity.getId());
        } else if (activity instanceof MatchingGame) {
            matchingGameItemRepository.deleteByMatchingGameId(activity.getId());
        }
        entityManager.remove(activity);
    }
}
