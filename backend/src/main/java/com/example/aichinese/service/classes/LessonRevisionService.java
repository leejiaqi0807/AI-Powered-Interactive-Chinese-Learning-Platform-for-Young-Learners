package com.example.aichinese.service.classes;

import java.time.LocalDateTime;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.FlashcardItem;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.LessonKeyPhrase;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.MatchingGameItem;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizOption;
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
 * lesson row with {@code revision_of_lesson_id}). The copy holds its own key phrases, video, activities and quizzes;
 * each copied part remembers the published part it came from ({@code revision_source_id}). Publishing applies the copy
 * to the published lesson part by part, so learners keep their completions, video progress and quiz attempts, then
 * deletes the copy. The questions of a quiz with a submitted attempt are never replaced (the editor locks them, and
 * publishing takes a write lock on the quiz row to serialize with in-flight learner submits); changed questions of any
 * other quiz replace the published ones, and answers saved in attempts still open go with them. A working copy only
 * adds or changes activities and quizzes, it never removes one.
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

        for (LessonKeyPhrase phrase : content.keyPhrases(lesson.getId())) {
            keyPhraseRepository.save(copyPhrase(phrase, saved));
        }
        for (RecordedLessonVideo video : videoRepository
                .findByLessonIdInAndActiveTrueOrderBySortOrderAscIdAsc(List.of(lesson.getId()))) {
            copyVideo(video, saved);
        }
        for (LessonActivity activity : content.activities(lesson.getId())) {
            copyActivityToRevision(activity, saved);
        }
        for (Quiz quiz : content.quizzes(lesson.getId())) {
            copyQuizToRevision(quiz, saved);
        }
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
        List<QuizQuestion> questions = content.questions(quiz.getId());
        Map<Long, List<QuizOption>> options = quizOptionRepository.findForQuestions(questions);
        for (QuizQuestion question : questions) {
            copyQuestion(question, saved, options.getOrDefault(question.getId(), List.of()));
        }
    }

    private void copyQuestion(QuizQuestion question, Quiz quiz, List<QuizOption> options) {
        QuizQuestion copy = new QuizQuestion();
        copy.setQuiz(quiz);
        copy.setSourceQuestion(question);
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
        for (QuizOption option : options) {
            QuizOption optionCopy = new QuizOption();
            optionCopy.setQuestion(saved);
            optionCopy.setOptionText(option.getOptionText());
            optionCopy.setCorrectOption(option.isCorrectOption());
            optionCopy.setFeedback(option.getFeedback());
            optionCopy.setSortOrder(option.getSortOrder());
            quizOptionRepository.save(optionCopy);
        }
    }

    /** A draft copy of {@code activity} (with its matching pairs or flashcards) in the working copy. */
    private void copyActivityToRevision(LessonActivity activity, Lesson revision) {
        switch (activity) {
            case Flashcard source -> {
                Flashcard copy = new Flashcard();
                copy.setRevisionSource(source);
                persistActivityCopy(source, copy, revision);
                copyFlashcardItems(content.flashcardItems(source.getId()), copy);
            }
            case MatchingGame source -> {
                MatchingGame copy = new MatchingGame();
                copy.setRevisionSource(source);
                persistActivityCopy(source, copy, revision);
                copyMatchingItems(content.matchingItems(source.getId()), copy);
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
        copy.setLessonPosition(source.getLessonPosition());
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
        for (Quiz quiz : content.quizzes(lesson.getId())) {
            quiz.setContentStatus(ContentStatus.PUBLISHED);
        }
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

        List<LessonKeyPhrase> livePhrases = content.keyPhrases(lesson.getId());
        List<LessonKeyPhrase> revisionPhrases = content.keyPhrases(revision.getId());
        if (!ClassContentSupport.keyPhraseViewsOf(livePhrases)
                .equals(ClassContentSupport.keyPhraseViewsOf(revisionPhrases))) {
            changed = true;
            keyPhraseRepository.deleteAll(livePhrases);
            keyPhraseRepository.flush();
            for (LessonKeyPhrase phrase : revisionPhrases) {
                phrase.setLesson(lesson);
            }
            keyPhraseRepository.flush();
        }

        changed |= applyVideos(revision, lesson);
        changed |= applyActivities(revision, lesson);
        changed |= applyQuizzes(revision, lesson);
        entityManager.flush();
        if (changed) {
            lesson.setUpdatedAt(LocalDateTime.now());
        }

        deleteLessonTree(revision);
        return changed;
    }

    /** A copy still points at the published video it came from; a new video replaces that one. */
    private boolean applyVideos(Lesson revision, Lesson lesson) {
        List<RecordedLessonVideo> revisionVideos = videoRepository
                .findByLessonIdInAndActiveTrueOrderBySortOrderAscIdAsc(List.of(revision.getId()));
        List<RecordedLessonVideo> liveVideos = videoRepository
                .findByLessonIdInAndActiveTrueOrderBySortOrderAscIdAsc(List.of(lesson.getId()));
        boolean changed = LessonRevisionDiff.videoChanged(
                liveVideos.isEmpty() ? null : liveVideos.getFirst(),
                revisionVideos.isEmpty() ? null : revisionVideos.getFirst());
        Set<Long> kept = new HashSet<>();
        for (RecordedLessonVideo copy : revisionVideos) {
            if (copy.getRevisionSourceId() != null) {
                kept.add(copy.getRevisionSourceId());
            } else {
                copy.setLesson(lesson);
            }
        }
        for (RecordedLessonVideo video : liveVideos) {
            if (!kept.contains(video.getId())) {
                // Serialize retirement with in-flight learner video-watched writes (course_packages -> recorded_lesson_videos).
                entityManager.lock(video, LockModeType.PESSIMISTIC_WRITE);
                if (!videoProgressRepository.existsByRecordedVideoId(video.getId())) {
                    UploadedFile supersededFile = video.getUploadedFile();
                    videoRepository.delete(video);
                    videoRepository.flush();
                    if (supersededFile != null) {
                        fileStorage.deleteUnusedRecordedVideo(supersededFile);
                    }
                } else {
                    video.setActive(false);
                }
            }
        }
        return changed;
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
        List<MatchingGameItem> liveItems = content.matchingItems(source.getId());
        List<MatchingGameItem> copyItems = content.matchingItems(copy.getId());
        if (ClassContentSupport.matchPairViewsOf(liveItems).equals(ClassContentSupport.matchPairViewsOf(copyItems))) {
            return false;
        }
        matchingGameItemRepository.deleteAll(liveItems);
        matchingGameItemRepository.flush();
        copyMatchingItems(copyItems, source);
        return true;
    }

    private boolean replaceFlashcardItems(Flashcard source, Flashcard copy) {
        List<FlashcardItem> liveItems = content.flashcardItems(source.getId());
        List<FlashcardItem> copyItems = content.flashcardItems(copy.getId());
        if (ClassContentSupport.cardViewsOf(liveItems).equals(ClassContentSupport.cardViewsOf(copyItems))) {
            return false;
        }
        flashcardItemRepository.deleteAll(liveItems);
        flashcardItemRepository.flush();
        copyFlashcardItems(copyItems, source);
        return true;
    }

    private boolean applyQuizzes(Lesson revision, Lesson lesson) {
        Map<Long, Quiz> sources = LessonRevisionDiff.indexQuizzes(content.quizzes(lesson.getId()));
        boolean changed = false;
        for (Quiz copy : content.quizzes(revision.getId())) {
            Quiz source = LessonRevisionDiff.sourceOf(copy, sources);
            if (source == null) {
                copy.setLesson(lesson);
                copy.setContentStatus(ContentStatus.PUBLISHED);
                changed = true;
                continue;
            }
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
        }
        return changed;
    }

    /**
     * Replaces the questions of a quiz without a submitted attempt while holding {@link LockModeType#PESSIMISTIC_WRITE}
     * on {@code source}; any answers saved in attempts still open go with the old questions.
     */
    private void replaceQuestions(Quiz source, List<QuizQuestion> sourceQuestions, List<QuizQuestion> copyQuestions) {
        quizAttemptAnswerRepository.deleteUnsubmittedByQuizId(source.getId());
        for (QuizQuestion question : copyQuestions) {
            question.setSourceQuestion(null);
            question.setQuiz(source);
        }
        // Flush the promoted questions and release their source links before deleting the old live rows.
        quizQuestionRepository.flush();
        deleteQuestions(sourceQuestions);
    }

    /**
     * Deletes a lesson that learners never saw (a working copy, or a draft of a deleted class) with every part of it.
     * Quizzes and activities that were moved to another lesson are no longer found here.
     */
    @Transactional
    public void deleteLessonTree(Lesson lesson) {
        deleteKeyPhrases(lesson.getId());
        removeDraftVideos(lesson);
        for (LessonActivity activity : content.activities(lesson.getId())) {
            deleteActivity(activity);
        }
        for (Quiz quiz : content.quizzes(lesson.getId())) {
            deleteQuestions(content.questions(quiz.getId()));
            quizRepository.delete(quiz);
        }
        lessonRepository.flush();
        lessonRepository.delete(lesson);
    }

    /** Edits affect an unpublished draft or working copy. Published video rows retain their learner progress. */
    void removeDraftVideos(Lesson draft) {
        List<RecordedLessonVideo> videos = videoRepository.findByLessonId(draft.getId());
        List<UploadedFile> files = videos.stream().map(RecordedLessonVideo::getUploadedFile)
                .filter(Objects::nonNull).distinct().toList();
        videoRepository.deleteAll(videos);
        files.forEach(fileStorage::deleteUnusedRecordedVideo);
    }

    private void deleteQuestions(List<QuizQuestion> questions) {
        deleteOptions(questions);
        quizQuestionRepository.deleteAll(questions);
        quizQuestionRepository.flush();
    }

    private void deleteOptions(List<QuizQuestion> questions) {
        if (questions.isEmpty()) {
            return;
        }
        quizOptionRepository.deleteAll(quizOptionRepository.findInDisplayOrder(
                questions.stream().map(QuizQuestion::getId).toList()));
        // Delete the options before deleting the questions.
        quizOptionRepository.flush();
    }

    void deleteKeyPhrases(Long lessonId) {
        keyPhraseRepository.deleteAll(content.keyPhrases(lessonId));
        keyPhraseRepository.flush();
    }

    private void deleteMatchingItems(Long gameId) {
        matchingGameItemRepository.deleteAll(content.matchingItems(gameId));
        matchingGameItemRepository.flush();
    }

    private void deleteFlashcardItems(Long flashcardId) {
        flashcardItemRepository.deleteAll(content.flashcardItems(flashcardId));
        flashcardItemRepository.flush();
    }

    private static LessonKeyPhrase copyPhrase(LessonKeyPhrase phrase, Lesson lesson) {
        LessonKeyPhrase copy = new LessonKeyPhrase();
        copy.setLesson(lesson);
        copy.setChinese(phrase.getChinese());
        copy.setPinyin(phrase.getPinyin());
        copy.setMeaning(phrase.getMeaning());
        copy.setSortOrder(phrase.getSortOrder());
        return copy;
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
        copy.setSortOrder(video.getSortOrder());
        copy.setActive(true);
        videoRepository.save(copy);
    }

    /** Copies the content of an activity (not its id, lesson, position, status or revision link). */
    private static void copyActivity(LessonActivity from, LessonActivity to) {
        to.setTitle(from.getTitle());
        to.setCreatedByUser(from.getCreatedByUser());
        if (from instanceof TracingExercise tracing && to instanceof TracingExercise copy) {
            copy.setTargetCharacter(tracing.getTargetCharacter());
            copy.setPinyin(tracing.getPinyin());
            copy.setMeaning(tracing.getMeaning());
        }
    }

    private void copyMatchingItems(List<MatchingGameItem> items, MatchingGame to) {
        for (MatchingGameItem item : items) {
            MatchingGameItem copy = new MatchingGameItem();
            copy.setMatchingGame(to);
            copy.setLeftText(item.getLeftText());
            copy.setRightText(item.getRightText());
            copy.setPinyin(item.getPinyin());
            copy.setSortOrder(item.getSortOrder());
            matchingGameItemRepository.save(copy);
        }
    }

    private void copyFlashcardItems(List<FlashcardItem> items, Flashcard to) {
        for (FlashcardItem item : items) {
            FlashcardItem copy = new FlashcardItem();
            copy.setFlashcard(to);
            copy.setHanzi(item.getHanzi());
            copy.setPinyin(item.getPinyin());
            copy.setMeaning(item.getMeaning());
            copy.setSortOrder(item.getSortOrder());
            flashcardItemRepository.save(copy);
        }
    }

    private void deleteActivity(LessonActivity activity) {
        if (activity instanceof Flashcard) {
            deleteFlashcardItems(activity.getId());
        } else if (activity instanceof MatchingGame) {
            deleteMatchingItems(activity.getId());
        }
        entityManager.remove(activity);
    }
}
