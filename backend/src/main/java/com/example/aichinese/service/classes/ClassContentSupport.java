package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.FlashcardItem;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.LessonKeyPhrase;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.MatchingGameItem;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.UploadedFile;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.base.PublishableContent;
import com.example.aichinese.entity.enums.ClassActivityType;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.FlashcardItemRepository;
import com.example.aichinese.repository.FlashcardRepository;
import com.example.aichinese.repository.LessonKeyPhraseRepository;
import com.example.aichinese.repository.LearningModuleRepository;
import com.example.aichinese.repository.LessonRepository;
import com.example.aichinese.repository.MatchingGameItemRepository;
import com.example.aichinese.repository.MatchingGameRepository;
import com.example.aichinese.repository.QuizQuestionRepository;
import com.example.aichinese.repository.QuizRepository;
import com.example.aichinese.repository.RecordedLessonVideoRepository;
import com.example.aichinese.repository.TracingExerciseRepository;

import lombok.RequiredArgsConstructor;

/**
 * Reads the structure of classes: a class's units in order, a unit's lessons (in order, never
 * revision copies), and a lesson's parts (key phrases, video, activities of the three tables in lesson order,
 * quizzes). Shared by the learner, admin and public class services.
 */
@Component
@RequiredArgsConstructor
public class ClassContentSupport {

    static final int UNITS_PER_CLASS = 2;
    private static final int MIN_PUBLISHED_LESSONS = 4;
    private static final int MAX_PUBLISHED_LESSONS = 6;

    static final String CLASS_NOT_FOUND = "Class was not found.";
    static final String LESSON_NOT_FOUND = "Lesson was not found.";
    static final String ACTIVITY_NOT_FOUND = "Activity was not found.";
    static final String VIDEO_NOT_FOUND = "Recorded video was not found.";

    /** A lesson has at most one activity of each type, shown in the type's fixed slot. */
    private static final Comparator<LessonActivity> ACTIVITY_ORDER =
            Comparator.comparingInt(activity -> typeOf(activity).lessonPosition());

    private final CoursePackageRepository coursePackageRepository;
    private final LearningModuleRepository learningModuleRepository;
    private final LessonRepository lessonRepository;
    private final LessonKeyPhraseRepository keyPhraseRepository;
    private final RecordedLessonVideoRepository videoRepository;
    private final FlashcardRepository flashcardRepository;
    private final FlashcardItemRepository flashcardItemRepository;
    private final TracingExerciseRepository tracingExerciseRepository;
    private final MatchingGameRepository matchingGameRepository;
    private final MatchingGameItemRepository matchingGameItemRepository;
    private final QuizRepository quizRepository;
    private final QuizQuestionRepository quizQuestionRepository;

    CoursePackage requireClass(Long classId) {
        return coursePackageRepository.findById(classId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, CLASS_NOT_FOUND));
    }

    /** The class's units in order. */
    List<LearningModule> units(CoursePackage coursePackage) {
        return unitsByClass(List.of(coursePackage)).getOrDefault(coursePackage.getId(), List.of());
    }

    Map<Long, List<LearningModule>> unitsByClass(Collection<CoursePackage> classes) {
        if (classes.isEmpty()) {
            return Map.of();
        }
        List<Long> classIds = classes.stream().map(CoursePackage::getId).toList();
        return learningModuleRepository.findUnitsInOrder(classIds).stream()
                .collect(Collectors.groupingBy(unit -> unit.getCoursePackage().getId()));
    }

    /** The lessons of the units (never revision copies), grouped by unit and in unit order. */
    Map<Long, List<Lesson>> lessonsByUnit(Collection<LearningModule> units) {
        if (units.isEmpty()) {
            return Map.of();
        }
        List<Long> unitIds = units.stream().map(LearningModule::getId).toList();
        return lessonRepository.findByModuleIdInAndRevisionOfIsNullOrderByUnitPositionAscIdAsc(unitIds).stream()
                .collect(Collectors.groupingBy(lesson -> lesson.getModule().getId()));
    }

    /** Every lesson of {@link #lessonsByUnit}. */
    static List<Lesson> allLessons(Map<Long, List<Lesson>> lessonsByUnit) {
        return lessonsByUnit.values().stream().flatMap(List::stream).toList();
    }

    long publishedLessonCount(CoursePackage coursePackage) {
        return lessonRepository.countPublishedInClass(coursePackage.getId());
    }

    /** Each unit must have a published lesson to count towards the class's two visible units. */
    static boolean canPublish(CoursePackage coursePackage, List<Lesson> lessons) {
        if (coursePackage.getContentStatus() != ContentStatus.DRAFT) {
            return false;
        }
        List<Lesson> published = lessons.stream().filter(ClassContentSupport::isLessonLive).toList();
        return published.size() >= MIN_PUBLISHED_LESSONS && published.size() <= MAX_PUBLISHED_LESSONS
                && published.stream().map(lesson -> lesson.getModule().getId()).distinct().count() == UNITS_PER_CLASS;
    }

    /** A live class at the limit needs to archive a lesson before publishing another. */
    boolean isFull(CoursePackage coursePackage) {
        return coursePackage.getContentStatus() == ContentStatus.PUBLISHED
                && publishedLessonCount(coursePackage) >= MAX_PUBLISHED_LESSONS;
    }

    /** The position of a new or moved lesson at the end of the unit. */
    int nextLessonPosition(LearningModule unit) {
        return Math.incrementExact(lessonRepository.lastPositionInUnit(unit.getId()));
    }

    /** The working copy of a published lesson, while it has unpublished changes. */
    Optional<Lesson> revisionOf(Lesson lesson) {
        return lessonRepository.findByRevisionOfId(lesson.getId());
    }

    /** The lesson's key phrases as the learner and the admin see them. */
    List<LessonResponses.KeyPhrase> keyPhraseViews(Long lessonId) {
        return keyPhraseRepository.findByLessonIdInOrderBySortOrderAscIdAsc(List.of(lessonId)).stream()
                .map(ClassContentSupport::keyPhraseView).toList();
    }

    /** Batch-loads key phrase views for multiple lessons in display order. */
    Map<Long, List<LessonResponses.KeyPhrase>> keyPhraseViewsByLesson(Collection<Long> lessonIds) {
        if (lessonIds.isEmpty()) {
            return Map.of();
        }
        return keyPhraseRepository.findByLessonIdInOrderBySortOrderAscIdAsc(lessonIds).stream()
                .collect(Collectors.groupingBy(
                        phrase -> phrase.getLesson().getId(),
                        Collectors.mapping(ClassContentSupport::keyPhraseView, Collectors.toList())));
    }

    private static LessonResponses.KeyPhrase keyPhraseView(LessonKeyPhrase phrase) {
        return new LessonResponses.KeyPhrase(phrase.getChinese(), phrase.getPinyin(), phrase.getMeaning());
    }

    /** The lesson’s current video. */
    public Optional<RecordedLessonVideo> video(Long lessonId) {
        return videoRepository.findByLessonIdAndActiveTrue(lessonId);
    }

    /** The recording a stream link names, while it is the lesson's current video. */
    UploadedFile requireRecording(Long lessonId, Long videoId) {
        return video(lessonId)
                .filter(video -> video.getId().equals(videoId))
                .map(RecordedLessonVideo::getUploadedFile)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, VIDEO_NOT_FOUND));
    }

    Map<Long, RecordedLessonVideo> videoByLesson(Collection<Long> lessonIds) {
        if (lessonIds.isEmpty()) {
            return Map.of();
        }
        return videoRepository.findByLessonIdInAndActiveTrue(lessonIds).stream()
                .collect(Collectors.toMap(video -> video.getLesson().getId(), video -> video));
    }

    /** The managed steps of one lesson version. Publication uses the same rows as the checklist. */
    record LessonSteps(Lesson lesson, List<LessonActivity> activities, Optional<Quiz> quiz) {
    }

    LessonSteps steps(Lesson lesson) {
        return new LessonSteps(lesson, activities(lesson.getId()), quiz(lesson.getId()));
    }

    /** Every activity of the lesson, in lesson order. */
    List<LessonActivity> activities(Long lessonId) {
        return activitiesByLesson(List.of(lessonId)).getOrDefault(lessonId, List.of());
    }

    /** The lesson's activities of one type (a lesson has at most one per type), reading only that type's table. */
    List<LessonActivity> activities(Long lessonId, ClassActivityType type) {
        return List.copyOf(switch (type) {
            case FLASHCARDS -> flashcardRepository.findByLessonIdIn(List.of(lessonId));
            case TRACING -> tracingExerciseRepository.findByLessonIdIn(List.of(lessonId));
            case MATCHING -> matchingGameRepository.findByLessonIdIn(List.of(lessonId));
        });
    }

    Map<Long, List<LessonActivity>> activitiesByLesson(Collection<Long> lessonIds) {
        if (lessonIds.isEmpty()) {
            return Map.of();
        }
        List<LessonActivity> all = new ArrayList<>();
        all.addAll(flashcardRepository.findByLessonIdIn(lessonIds));
        all.addAll(tracingExerciseRepository.findByLessonIdIn(lessonIds));
        all.addAll(matchingGameRepository.findByLessonIdIn(lessonIds));
        all.sort(ACTIVITY_ORDER);
        return all.stream().collect(Collectors.groupingBy(activity -> activity.getLesson().getId()));
    }

    Optional<? extends LessonActivity> findActivity(ClassActivityType type, Long id) {
        return switch (type) {
            case FLASHCARDS -> flashcardRepository.findById(id);
            case TRACING -> tracingExerciseRepository.findById(id);
            case MATCHING -> matchingGameRepository.findById(id);
        };
    }

    List<MatchingGameItem> matchingItems(Long gameId) {
        return matchingGameItemRepository.findInDisplayOrder(gameId);
    }

    /** The cards of a Flashcards activity as the editor, the preview and the learner see them (and a revision compares). */
    List<LessonResponses.KeyPhrase> cardViews(Long flashcardId) {
        return flashcardItemRepository.findInDisplayOrder(flashcardId).stream()
                .map(ClassContentSupport::cardView).toList();
    }

    /** Batch-loads card views for multiple Flashcards activities in display order. */
    Map<Long, List<LessonResponses.KeyPhrase>> cardViewsByFlashcard(Collection<Long> flashcardIds) {
        if (flashcardIds.isEmpty()) {
            return Map.of();
        }
        return flashcardItemRepository.findInDisplayOrder(flashcardIds).stream()
                .collect(Collectors.groupingBy(
                        card -> card.getFlashcard().getId(),
                        Collectors.mapping(ClassContentSupport::cardView, Collectors.toList())));
    }

    private static LessonResponses.KeyPhrase cardView(FlashcardItem card) {
        return new LessonResponses.KeyPhrase(card.getHanzi(), card.getPinyin(), card.getMeaning());
    }

    /** The pairs of a matching activity as the editor shows them (and a revision compares them). */
    List<LessonResponses.KeyPhrase> matchPairs(Long gameId) {
        return matchingItems(gameId).stream().map(ClassContentSupport::matchPairView).toList();
    }

    /** Batch-loads match pairs for multiple Matching activities in display order. */
    Map<Long, List<LessonResponses.KeyPhrase>> matchPairsByGame(Collection<Long> gameIds) {
        if (gameIds.isEmpty()) {
            return Map.of();
        }
        return matchingGameItemRepository.findInDisplayOrder(gameIds).stream()
                .collect(Collectors.groupingBy(
                        item -> item.getMatchingGame().getId(),
                        Collectors.mapping(ClassContentSupport::matchPairView, Collectors.toList())));
    }

    private static LessonResponses.KeyPhrase matchPairView(MatchingGameItem item) {
        return new LessonResponses.KeyPhrase(item.getLeftText(), item.getPinyin(), item.getRightText());
    }

    Optional<Quiz> quiz(Long lessonId) {
        return quizRepository.findByLessonId(lessonId);
    }

    Map<Long, Quiz> quizByLesson(Collection<Long> lessonIds) {
        if (lessonIds.isEmpty()) {
            return Map.of();
        }
        return quizRepository.findByLessonIdIn(lessonIds).stream()
                .collect(Collectors.toMap(quiz -> quiz.getLesson().getId(), quiz -> quiz));
    }

    List<QuizQuestion> questions(Long quizId) {
        return quizQuestionRepository.findInDisplayOrder(List.of(quizId));
    }

    /** Batch-loads questions in display order for multiple quizzes. */
    Map<Long, List<QuizQuestion>> questionsByQuiz(Collection<Long> quizIds) {
        if (quizIds.isEmpty()) {
            return Map.of();
        }
        return quizQuestionRepository.findInDisplayOrder(quizIds).stream()
                .collect(Collectors.groupingBy(question -> question.getQuiz().getId()));
    }

    int questionCount(Long quizId) {
        return Math.toIntExact(quizQuestionRepository.countByQuizId(quizId));
    }

    public static ClassActivityType typeOf(LessonActivity activity) {
        return switch (activity) {
            case Flashcard flashcard -> ClassActivityType.FLASHCARDS;
            case TracingExercise tracing -> ClassActivityType.TRACING;
            case MatchingGame game -> ClassActivityType.MATCHING;
            default -> throw new IllegalStateException("Unknown lesson activity " + activity);
        };
    }

    /** A new, empty activity of the type. */
    static LessonActivity newActivity(ClassActivityType type) {
        return switch (type) {
            case FLASHCARDS -> new Flashcard();
            case TRACING -> new TracingExercise();
            case MATCHING -> new MatchingGame();
        };
    }

    /** Publication of this part only. Callers check lesson access separately. */
    static boolean isLive(PublishableContent activityOrQuiz) {
        return activityOrQuiz.getContentStatus() == ContentStatus.PUBLISHED;
    }

    /** A lesson learners may open: published and not a working copy. */
    static boolean isLessonLive(Lesson lesson) {
        return lesson.getContentStatus() == ContentStatus.PUBLISHED && lesson.getRevisionOf() == null;
    }
}
