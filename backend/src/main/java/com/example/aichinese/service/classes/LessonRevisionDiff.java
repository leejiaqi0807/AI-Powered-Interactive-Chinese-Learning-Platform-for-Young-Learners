package com.example.aichinese.service.classes;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.function.BiPredicate;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.springframework.stereotype.Component;

import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.repository.QuizAttemptRepository;
import com.example.aichinese.repository.QuizOptionRepository;
import com.example.aichinese.service.classes.ClassContentSupport.ActivityKey;

import lombok.RequiredArgsConstructor;

/**
 * Read-only change detection between published lessons and their working copies ({@code revision_of_lesson_id}).
 * Batches lesson-level queries (key phrases, videos, activities, quizzes) and short-circuits earlier stages before
 * loading activity items or quiz questions.
 */
@Component
@RequiredArgsConstructor
class LessonRevisionDiff {

    private final ClassContentSupport content;
    private final QuizOptionRepository quizOptionRepository;
    private final QuizAttemptRepository quizAttemptRepository;

    /** Whether a working copy differs from its published lesson in anything learners would see. */
    boolean hasChanges(Lesson revision) {
        return !changedLessonIds(List.of(revision)).isEmpty();
    }

    /** Published lesson ids whose working copy differs from the live lesson. */
    Set<Long> changedLessonIds(Collection<Lesson> revisions) {
        if (revisions.isEmpty()) {
            return Set.of();
        }
        Set<Long> changed = new HashSet<>();
        List<Lesson> remaining = new ArrayList<>(revisions);
        remaining.removeIf(revision -> revision.getRevisionOf() == null);
        removeChanged(remaining, changed, LessonRevisionDiff::detailsChanged);

        // The batch readers skip empty id lists. Each stage only fetches lessons still equal so far.
        var phrases = content.keyPhraseViewsByLesson(lessonAndRevisionIds(remaining));
        removeChanged(remaining, changed, (live, copy) ->
                !Objects.equals(phrases.get(live.getId()), phrases.get(copy.getId())));

        var videos = content.videoByLesson(lessonAndRevisionIds(remaining));
        removeChanged(remaining, changed, (live, copy) -> videoChanged(videos.get(live.getId()), videos.get(copy.getId())));

        compareActivities(remaining, changed);
        compareQuizzes(remaining, changed);
        return Set.copyOf(changed);
    }

    static boolean detailsChanged(Lesson lesson, Lesson revision) {
        return !Objects.equals(lesson.getTitle(), revision.getTitle());
    }

    static boolean videoChanged(RecordedLessonVideo before, RecordedLessonVideo after) {
        if (before == null || after == null) {
            return before != after;
        }
        return !Objects.equals(after.getRevisionSourceId(), before.getId());
    }

    /**
     * Questions learners already answered stay as they are: those of a quiz with a submitted attempt, and those of a
     * working copy of such a quiz (the editor locks them, and publishing never replaces them).
     */
    boolean questionsLocked(Quiz quiz) {
        Long publishedId = quiz.getRevisionSourceId() == null ? quiz.getId() : quiz.getRevisionSourceId();
        return quizAttemptRepository.existsByQuizIdAndSubmittedTrue(publishedId);
    }

    /**
     * Whether the working copy holds question corrections that can no longer go live, because learners have taken the
     * published quiz since. They are no unpublished changes, but they are kept: a copy of the lesson can use them.
     */
    boolean correctionsWaiting(Lesson revision) {
        return content.quiz(revision.getId())
                .filter(quiz -> quiz.getRevisionSourceId() != null && questionsLocked(quiz))
                .map(quiz -> questionVersions(quiz).changed())
                .orElse(false);
    }

    record QuestionVersions(List<QuizQuestion> published, List<QuizQuestion> revised,
            Map<Long, List<QuizOption>> options) {
        private QuestionVersions(Quiz copy, Map<Long, List<QuizQuestion>> questions,
                Map<Long, List<QuizOption>> options) {
            this(questions.getOrDefault(copy.getRevisionSourceId(), List.of()),
                    questions.getOrDefault(copy.getId(), List.of()), options);
        }

        QuestionContent contentOf(QuizQuestion question) {
            return questionContent(question, options.getOrDefault(question.getId(), List.of()));
        }

        boolean changed() {
            if (published.size() != revised.size()) {
                return true;
            }
            for (int i = 0; i < published.size(); i++) {
                if (!contentOf(published.get(i)).equals(contentOf(revised.get(i)))) {
                    return true;
                }
            }
            return false;
        }
    }

    /** Load the pair together so rendering or publishing uses the same questions and options as the comparison. */
    QuestionVersions questionVersions(Quiz copy) {
        var questions = content.questionsByQuiz(List.of(copy.getRevisionSourceId(), copy.getId()));
        var options = quizOptionRepository.findForQuestions(questions.values().stream().flatMap(List::stream).toList());
        return new QuestionVersions(copy, questions, options);
    }

    static boolean activityMetaOrTracingChanged(LessonActivity source, LessonActivity copy) {
        if (!Objects.equals(source.getTitle(), copy.getTitle())) {
            return true;
        }
        return source instanceof TracingExercise published && copy instanceof TracingExercise revised
                && !TracingCharacters.read(published).equals(TracingCharacters.read(revised));
    }

    static Map<ActivityKey, LessonActivity> indexActivities(List<LessonActivity> activities) {
        return activities.stream().collect(Collectors.toMap(ActivityKey::of, Function.identity()));
    }

    /** The published activity a copy came from; null for an activity new in the working copy. */
    static LessonActivity sourceOf(LessonActivity copy, Map<ActivityKey, LessonActivity> sources) {
        return copy.getRevisionSourceId() == null
                ? null
                : sources.get(new ActivityKey(ClassContentSupport.typeOf(copy), copy.getRevisionSourceId()));
    }

    private static List<Long> lessonAndRevisionIds(List<Lesson> revisions) {
        List<Long> ids = new ArrayList<>(revisions.size() * 2);
        for (Lesson revision : revisions) {
            ids.add(revision.getRevisionOf().getId());
            ids.add(revision.getId());
        }
        return ids;
    }

    private static void removeChanged(List<Lesson> remaining, Set<Long> changed, BiPredicate<Lesson, Lesson> differs) {
        remaining.removeIf(copy -> {
            Lesson live = copy.getRevisionOf();
            if (!differs.test(live, copy)) {
                return false;
            }
            changed.add(live.getId());
            return true;
        });
    }

    /** Compare metadata before fetching the child rows. Activity ids are only unique within their own table. */
    private void compareActivities(List<Lesson> remaining, Set<Long> changed) {
        var activities = content.activitiesByLesson(lessonAndRevisionIds(remaining));
        removeChanged(remaining, changed, (live, copy) -> {
            var sources = indexActivities(activities.getOrDefault(live.getId(), List.of()));
            for (LessonActivity activity : activities.getOrDefault(copy.getId(), List.of())) {
                LessonActivity source = sourceOf(activity, sources);
                if (source == null || activityMetaOrTracingChanged(source, activity)) {
                    return true;
                }
            }
            return false;
        });

        Set<Long> flashcards = new HashSet<>();
        Set<Long> games = new HashSet<>();
        for (Lesson copy : remaining) {
            for (LessonActivity activity : activities.getOrDefault(copy.getId(), List.of())) {
                if (activity instanceof TracingExercise) {
                    continue;
                }
                Set<Long> ids = activity instanceof Flashcard ? flashcards : games;
                ids.add(activity.getRevisionSourceId());
                ids.add(activity.getId());
            }
        }
        var cards = content.cardViewsByFlashcard(flashcards);
        var pairs = content.matchPairsByGame(games);
        removeChanged(remaining, changed, (live, copy) -> {
            for (LessonActivity activity : activities.getOrDefault(copy.getId(), List.of())) {
                if (activity instanceof TracingExercise) {
                    continue;
                }
                var items = activity instanceof Flashcard ? cards : pairs;
                if (!Objects.equals(items.get(activity.getRevisionSourceId()), items.get(activity.getId()))) {
                    return true;
                }
            }
            return false;
        });
    }

    /** Only unlocked quizzes can change questions. Batch the lock check, questions and options across lessons. */
    private void compareQuizzes(List<Lesson> remaining, Set<Long> changed) {
        var quizzes = content.quizByLesson(lessonAndRevisionIds(remaining));
        removeChanged(remaining, changed, (live, copy) -> {
            Quiz source = quizzes.get(live.getId());
            Quiz quiz = quizzes.get(copy.getId());
            if (source == null || quiz == null) {
                return source != quiz;
            }
            return !source.getId().equals(quiz.getRevisionSourceId()) || source.isHintsAllowed() != quiz.isHintsAllowed();
        });

        List<Quiz> copies = remaining.stream().map(copy -> quizzes.get(copy.getId())).filter(Objects::nonNull).toList();
        if (copies.isEmpty()) {
            return;
        }
        Set<Long> locked = quizAttemptRepository.findSubmittedQuizIds(copies.stream().map(Quiz::getRevisionSourceId).toList());
        List<Quiz> unlocked = copies.stream().filter(quiz -> !locked.contains(quiz.getRevisionSourceId())).toList();
        if (unlocked.isEmpty()) {
            return;
        }
        var questions = content.questionsByQuiz(unlocked.stream()
                .flatMap(quiz -> Stream.of(quiz.getRevisionSourceId(), quiz.getId())).toList());
        var options = quizOptionRepository.findForQuestions(questions.values().stream().flatMap(List::stream).toList());
        for (Quiz quiz : unlocked) {
            if (new QuestionVersions(quiz, questions, options).changed()) {
                changed.add(quiz.getLesson().getRevisionOf().getId());
            }
        }
    }

    /** What learners see of a question and its answers: questions with equal contents are the same. */
    record OptionContent(String text, boolean correct, String feedback) {
    }

    record QuestionContent(QuizQuestionType type, String text, String answer, String explanation, String hint,
            Integer points, String audioUrl, String imageUrl, boolean aiDraft, List<OptionContent> options) {
    }

    static QuestionContent questionContent(QuizQuestion question, List<QuizOption> options) {
        return new QuestionContent(
                question.getQuestionType(), question.getQuestionText(), question.getCorrectAnswerText(),
                question.getExplanation(), question.getHint(), question.getPoints(),
                question.getAudioUrl(), question.getImageUrl(), question.isAiDraft(),
                options.stream()
                        .map(option -> new OptionContent(option.getOptionText(), option.isCorrectOption(),
                                option.getFeedback()))
                        .toList());
    }
}
