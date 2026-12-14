package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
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
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.base.PublishableContent;
import com.example.aichinese.entity.enums.ClassActivityType;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.FlashcardItemRepository;
import com.example.aichinese.repository.FlashcardRepository;
import com.example.aichinese.repository.LessonKeyPhraseRepository;
import com.example.aichinese.repository.LessonRepository;
import com.example.aichinese.repository.MatchingGameItemRepository;
import com.example.aichinese.repository.MatchingGameRepository;
import com.example.aichinese.repository.PackageItemRepository;
import com.example.aichinese.repository.PackageItemRepository.ClassUnit;
import com.example.aichinese.repository.QuizQuestionRepository;
import com.example.aichinese.repository.QuizRepository;
import com.example.aichinese.repository.RecordedLessonVideoRepository;
import com.example.aichinese.repository.TracingExerciseRepository;
import com.example.aichinese.repository.projection.IdCountProjection;

import lombok.RequiredArgsConstructor;

/**
 * Reads the structure of classes: a class's units (its package items, in order), a unit's lessons (in order, never
 * revision copies), and a lesson's parts (key phrases, video, activities of the three tables in lesson order,
 * quizzes). Shared by the learner, admin and public class services.
 */
@Component
@RequiredArgsConstructor
public class ClassContentSupport {

    static final String CLASS_NOT_FOUND = "Class was not found.";
    static final String LESSON_NOT_FOUND = "Lesson was not found.";

    /** A lesson has at most one activity of each type, shown in the type's fixed slot. */
    private static final Comparator<LessonActivity> ACTIVITY_ORDER = Comparator
            .comparingInt((LessonActivity activity) -> typeOf(activity).lessonPosition())
            .thenComparing(LessonActivity::getId);

    private final CoursePackageRepository coursePackageRepository;
    private final PackageItemRepository packageItemRepository;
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
    public List<LearningModule> units(CoursePackage coursePackage) {
        return unitsByClass(List.of(coursePackage)).getOrDefault(coursePackage.getId(), List.of());
    }

    public Map<Long, List<LearningModule>> unitsByClass(Collection<CoursePackage> classes) {
        if (classes.isEmpty()) {
            return Map.of();
        }
        List<Long> classIds = classes.stream().map(CoursePackage::getId).toList();
        return packageItemRepository.findUnitsInOrder(classIds).stream()
                .collect(Collectors.groupingBy(ClassUnit::classId, Collectors.mapping(ClassUnit::unit, Collectors.toList())));
    }

    /** The lessons of the units (never revision copies), grouped by unit and in unit order. */
    public Map<Long, List<Lesson>> lessonsByUnit(Collection<LearningModule> units) {
        if (units.isEmpty()) {
            return Map.of();
        }
        Map<Long, List<Lesson>> result = new LinkedHashMap<>();
        units.forEach(unit -> result.put(unit.getId(), new ArrayList<>()));
        for (Lesson lesson : lessonRepository.findByModuleIdInAndRevisionOfIsNullOrderByUnitPositionAscIdAsc(
                units.stream().map(LearningModule::getId).toList())) {
            result.get(lesson.getModule().getId()).add(lesson);
        }
        return result;
    }

    /** Every lesson of {@link #lessonsByUnit}, unit after unit. */
    static List<Lesson> allLessons(Map<Long, List<Lesson>> lessonsByUnit) {
        return lessonsByUnit.values().stream().flatMap(List::stream).toList();
    }

    /** The position of a new or moved lesson at the end of the unit. */
    int nextLessonPosition(LearningModule unit) {
        return Math.incrementExact(lessonRepository.lastPositionInUnit(unit.getId()));
    }

    /** The class of the lesson's unit (every unit belongs to exactly one class). */
    public CoursePackage requireClassOfLesson(Lesson lesson) {
        return packageItemRepository.findClassOfUnit(lesson.getModule().getId())
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, LESSON_NOT_FOUND));
    }

    /** The working copy of a published lesson, while it has unpublished changes. */
    public Optional<Lesson> revisionOf(Lesson lesson) {
        return lessonRepository.findFirstByRevisionOfIdOrderByIdDesc(lesson.getId());
    }

    public List<LessonKeyPhrase> keyPhrases(Long lessonId) {
        return keyPhraseRepository.findByLessonIdInOrderBySortOrderAscIdAsc(List.of(lessonId));
    }

    /** The lesson's key phrases as the learner and the admin see them. */
    public List<LessonResponses.KeyPhrase> keyPhraseViews(Long lessonId) {
        return keyPhraseViewsOf(keyPhrases(lessonId));
    }

    static List<LessonResponses.KeyPhrase> keyPhraseViewsOf(List<LessonKeyPhrase> phrases) {
        return phrases.stream().map(ClassContentSupport::keyPhraseView).toList();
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

    /** The lesson's one short video (the first active one). */
    public Optional<RecordedLessonVideo> video(Long lessonId) {
        return videoRepository.findFirstByLessonIdAndActiveTrueOrderBySortOrderAscIdAsc(lessonId);
    }

    public Map<Long, RecordedLessonVideo> videoByLesson(Collection<Long> lessonIds) {
        if (lessonIds.isEmpty()) {
            return Map.of();
        }
        Map<Long, RecordedLessonVideo> result = new HashMap<>();
        videoRepository.findByLessonIdInAndActiveTrueOrderBySortOrderAscIdAsc(lessonIds)
                .forEach(video -> result.putIfAbsent(video.getLesson().getId(), video));
        return result;
    }

    /** Every activity of the lesson, in lesson order. */
    public List<LessonActivity> activities(Long lessonId) {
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

    public Map<Long, List<LessonActivity>> activitiesByLesson(Collection<Long> lessonIds) {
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

    public Optional<? extends LessonActivity> findActivity(ClassActivityType type, Long id) {
        return switch (type) {
            case FLASHCARDS -> flashcardRepository.findById(id);
            case TRACING -> tracingExerciseRepository.findById(id);
            case MATCHING -> matchingGameRepository.findById(id);
        };
    }

    public List<MatchingGameItem> matchingItems(Long gameId) {
        return matchingGameItemRepository.findInDisplayOrder(gameId);
    }

    /** The cards of a lesson's Flashcards activity, in order. */
    public List<FlashcardItem> flashcardItems(Long flashcardId) {
        return flashcardItemRepository.findByFlashcardIdOrderBySortOrderAscIdAsc(flashcardId);
    }

    /** The cards of a Flashcards activity as the editor, the preview and the learner see them (and a revision compares). */
    public List<LessonResponses.KeyPhrase> cardViews(Long flashcardId) {
        return cardViewsOf(flashcardItems(flashcardId));
    }

    static List<LessonResponses.KeyPhrase> cardViewsOf(List<FlashcardItem> items) {
        return items.stream().map(ClassContentSupport::cardView).toList();
    }

    /** Batch-loads card views for multiple Flashcards activities in display order. */
    Map<Long, List<LessonResponses.KeyPhrase>> cardViewsByFlashcard(Collection<Long> flashcardIds) {
        if (flashcardIds.isEmpty()) {
            return Map.of();
        }
        return flashcardItemRepository.findByFlashcardIdInOrderBySortOrderAscIdAsc(flashcardIds).stream()
                .collect(Collectors.groupingBy(
                        card -> card.getFlashcard().getId(),
                        Collectors.mapping(ClassContentSupport::cardView, Collectors.toList())));
    }

    private static LessonResponses.KeyPhrase cardView(FlashcardItem card) {
        return new LessonResponses.KeyPhrase(card.getHanzi(), card.getPinyin(), card.getMeaning());
    }

    /** The pairs of a matching activity as the editor shows them (and a revision compares them). */
    List<LessonResponses.KeyPhrase> matchPairs(Long gameId) {
        return matchPairViewsOf(matchingItems(gameId));
    }

    static List<LessonResponses.KeyPhrase> matchPairViewsOf(List<MatchingGameItem> items) {
        return items.stream().map(ClassContentSupport::matchPairView).toList();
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

    /** Every quiz of the lesson, oldest first. */
    public List<Quiz> quizzes(Long lessonId) {
        return quizRepository.findByLessonIdInOrderByCreatedAtAscIdAsc(List.of(lessonId));
    }

    public Map<Long, List<Quiz>> quizzesByLesson(Collection<Long> lessonIds) {
        if (lessonIds.isEmpty()) {
            return Map.of();
        }
        return quizRepository.findByLessonIdInOrderByCreatedAtAscIdAsc(lessonIds).stream()
                .collect(Collectors.groupingBy(quiz -> quiz.getLesson().getId(), LinkedHashMap::new, Collectors.toList()));
    }

    public List<QuizQuestion> questions(Long quizId) {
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

    Map<Long, Integer> questionCounts(Collection<Long> quizIds) {
        if (quizIds.isEmpty()) {
            return Map.of();
        }
        return quizQuestionRepository.countByQuiz(quizIds).stream()
                .collect(Collectors.toMap(IdCountProjection::getId, row -> Math.toIntExact(row.getTotal())));
    }

    /** Activities in different tables can have the same numeric ID. */
    public record ActivityKey(ClassActivityType type, Long id) {
        static ActivityKey of(LessonActivity activity) {
            return new ActivityKey(typeOf(activity), activity.getId());
        }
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

    /** Activities and quizzes learners see: published, inside a published lesson. */
    public static boolean isLive(PublishableContent activityOrQuiz) {
        return activityOrQuiz.getContentStatus() == ContentStatus.PUBLISHED;
    }

    /** A lesson learners may open: published and not a working copy. */
    public static boolean isLessonLive(Lesson lesson) {
        return lesson.getContentStatus() == ContentStatus.PUBLISHED && lesson.getRevisionOf() == null;
    }
}
