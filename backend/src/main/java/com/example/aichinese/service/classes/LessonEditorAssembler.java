package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.dto.classes.AdminClassResponses;
import com.example.aichinese.dto.classes.LessonResponses;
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
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.enums.ClassActivityType;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.repository.QuizOptionRepository;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * What the admin lesson editor shows: a version of the lesson (the lesson itself, or its working copy while it has
 * unpublished changes) with its parts, and the checklist of what publishing needs (Library · UI rules, Classes): a
 * video, key phrases, the 3 activities, a quiz of exactly 5 questions each with a correct answer and none of them an
 * unchecked AI draft, and pinyin for every new word.
 */
@Component
@RequiredArgsConstructor
class LessonEditorAssembler {

    // Publish blockers of the checklist that have their own message.
    private static final String MISSING_AI_DRAFTS = "AI_DRAFTS";
    private static final String MISSING_PINYIN = "PINYIN";

    private final ClassContentSupport content;
    private final LessonRevisionDiff diff;
    private final QuizOptionRepository quizOptionRepository;
    private final UploadProperties uploadProperties;

    /** The editor of the lesson, showing its working copy while it has one. */
    AdminClassResponses.LessonEditor view(CoursePackage coursePackage, Lesson lesson) {
        return view(coursePackage, lesson, content.revisionOf(lesson).orElse(lesson));
    }

    AdminClassResponses.LessonEditor view(CoursePackage coursePackage, Lesson lesson, Lesson shown) {
        return view(coursePackage, lesson, shown, shown.getRevisionOf() != null && diff.hasChanges(shown));
    }

    /** Overload used when the caller has already resolved {@code shown} and whether it has unpublished changes. */
    AdminClassResponses.LessonEditor view(
            CoursePackage coursePackage, Lesson lesson, Lesson shown, boolean hasUnpublishedChanges) {
        return view(coursePackage, lesson, shown, hasUnpublishedChanges, readEditorContent(shown));
    }

    AdminClassResponses.LessonEditor view(CoursePackage coursePackage, Lesson lesson, Lesson shown,
            boolean hasUnpublishedChanges, EditorContent parts) {
        boolean editable = coursePackage.getContentStatus() != ContentStatus.ARCHIVED
                && lesson.getContentStatus() != ContentStatus.ARCHIVED;
        List<LearningModule> units = content.units(coursePackage);
        return new AdminClassResponses.LessonEditor(
                lesson.getId(),
                coursePackage.getId(),
                coursePackage.getTitle(),
                coursePackage.getContentStatus(),
                lesson.getModule().getId(),
                lesson.getModule().getTitle(),
                units.stream().map(unit -> new AdminClassResponses.UnitOption(unit.getId(), unit.getTitle())).toList(),
                lesson.getContentStatus(),
                hasUnpublishedChanges,
                editable,
                lesson.getContentStatus() != ContentStatus.PUBLISHED && content.isFull(coursePackage),
                shown.getTitle(),
                parts.keyPhrases(),
                parts.video(),
                uploadProperties.getMaxVideoFileSize().toBytes(),
                parts.activities(),
                parts.quiz(),
                parts.checklist(),
                lesson.getUpdatedAt());
    }

    /** The publish checks, on the version the editor shows (the working copy of a published lesson). */
    EditorContent requireComplete(Lesson shown) {
        EditorContent parts = readEditorContent(shown);
        AdminClassResponses.Checklist checklist = parts.checklist();
        if (!checklist.videoAdded() || !checklist.keyPhrasesAdded()
                || !checklist.activitiesComplete() || !checklist.quizReady()) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "To publish, add a video, key phrases, all 3 activities and a 5-question quiz.");
        }
        if (checklist.missing().contains(MISSING_AI_DRAFTS)) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "Check the AI-drafted quiz questions before you publish: keep or edit each one.");
        }
        if (!checklist.pinyinComplete()) {
            throw new ResponseStatusException(BAD_REQUEST, "Add pinyin to every new word before you publish.");
        }
        return parts;
    }

    private EditorContent readEditorContent(Lesson lesson) {
        Long lessonId = lesson.getId();
        AdminClassResponses.Video video = content.video(lessonId)
                .map(found -> videoView(lesson, found))
                .orElse(null);
        List<LessonResponses.KeyPhrase> keyPhrases = content.keyPhraseViews(lessonId);
        List<AdminClassResponses.Activity> activities = content.activities(lessonId).stream().map(this::activityView).toList();
        AdminClassResponses.Quiz quiz = content.quiz(lessonId).map(this::quizView).orElse(null);
        return new EditorContent(video, keyPhrases, activities, quiz);
    }

    /** The stream follows the version the editor shows, so an admin can watch a recording before it is published. */
    private static AdminClassResponses.Video videoView(Lesson version, RecordedLessonVideo video) {
        Long lessonId = version.getRevisionOf() == null ? version.getId() : version.getRevisionOf().getId();
        return new AdminClassResponses.Video(video.getId(), video.getTitle(), video.getExternalVideoUrl(),
                video.getUploadedFile() == null ? null
                        : "/api/v1/admin/lessons/" + lessonId + "/video/" + video.getId() + "/stream",
                video.getDurationSeconds());
    }

    private AdminClassResponses.Activity activityView(LessonActivity activity) {
        return switch (activity) {
            case TracingExercise tracing -> new AdminClassResponses.Activity(
                    ClassActivityType.TRACING, tracing.getId(), tracing.getTitle(),
                    ClassActivityType.TRACING.lessonPosition(), TracingCharacters.read(tracing), List.of(), List.of());
            case MatchingGame game -> new AdminClassResponses.Activity(
                    ClassActivityType.MATCHING, game.getId(), game.getTitle(),
                    ClassActivityType.MATCHING.lessonPosition(), List.of(), content.matchPairs(game.getId()), List.of());
            case Flashcard flashcards -> new AdminClassResponses.Activity(
                    ClassActivityType.FLASHCARDS, flashcards.getId(), flashcards.getTitle(),
                    ClassActivityType.FLASHCARDS.lessonPosition(), List.of(), List.of(), content.cardViews(flashcards.getId()));
            default -> throw new IllegalStateException("Unknown lesson activity " + activity);
        };
    }

    private AdminClassResponses.Quiz quizView(Quiz quiz) {
        boolean locked = diff.questionsLocked(quiz);
        // A locked quiz's published questions can no longer change, so show the live questions even on a working copy.
        boolean correctionsWaiting = false;
        List<QuizQuestion> questions;
        Map<Long, List<QuizOption>> options;
        if (locked && quiz.getRevisionSourceId() != null) {
            var versions = diff.questionVersions(quiz);
            questions = versions.published();
            options = versions.options();
            correctionsWaiting = versions.changed();
        } else {
            questions = content.questions(quiz.getId());
            options = quizOptionRepository.findForQuestions(questions);
        }
        List<AdminClassResponses.Question> questionViews = new ArrayList<>();
        int number = 1;
        for (QuizQuestion question : questions) {
            questionViews.add(new AdminClassResponses.Question(
                    question.getId(),
                    number++,
                    question.getQuestionType(),
                    question.getQuestionText(),
                    question.getPoints(),
                    question.getCorrectAnswerText(),
                    question.getExplanation(),
                    question.getHint(),
                    question.getAudioUrl(),
                    question.getImageUrl(),
                    options.getOrDefault(question.getId(), List.of()).stream()
                            .map(option -> new AdminClassResponses.QuestionOption(option.getId(), option.getOptionText(),
                                    option.isCorrectOption(), option.getFeedback()))
                            .toList(),
                    question.isAiDraft()));
        }
        return new AdminClassResponses.Quiz(
                quiz.getId(), quiz.isHintsAllowed(), locked, correctionsWaiting, questionViews);
    }

    record EditorContent(
            AdminClassResponses.Video video,
            List<LessonResponses.KeyPhrase> keyPhrases,
            List<AdminClassResponses.Activity> activities,
            AdminClassResponses.Quiz quiz) {

        /**
         * What publishing needs, from the parts of the version the editor shows. The questions of a quiz learners have
         * already answered (locked) count as they are: they can no longer change.
         */
        AdminClassResponses.Checklist checklist() {
            boolean videoAdded = video != null;
            boolean keyPhrasesAdded = !keyPhrases.isEmpty();
            boolean activitiesComplete = activities.stream()
                    .filter(activity -> activityHasMaterial(activity, keyPhrasesAdded))
                    .map(AdminClassResponses.Activity::type)
                    .distinct()
                    .count() == ClassActivityType.values().length;
            boolean quizReady = quiz != null && (quiz.questionsLocked()
                    || (quiz.questions().size() == LessonQuizEditor.QUESTION_COUNT
                            && quiz.questions().stream().allMatch(LessonEditorAssembler::readyQuestion)));
            boolean aiDraftsChecked = quiz == null || quiz.questionsLocked()
                    || quiz.questions().stream().noneMatch(AdminClassResponses.Question::aiDraft);
            boolean pinyinComplete = keyPhrases.stream().allMatch(phrase -> notBlank(phrase.pinyin()))
                    && activities.stream().allMatch(activity ->
                            activity.cards().stream().allMatch(card -> notBlank(card.pinyin()))
                                    && activity.characters().stream().allMatch(character -> notBlank(character.pinyin()))
                                    && activity.pairs().stream().allMatch(pair -> notBlank(pair.pinyin())));
            List<String> missing = new ArrayList<>();
            if (!videoAdded) {
                missing.add("VIDEO");
            }
            if (!keyPhrasesAdded) {
                missing.add("KEY_PHRASES");
            }
            if (!activitiesComplete) {
                missing.add("ACTIVITIES");
            }
            if (!quizReady) {
                missing.add("QUIZ");
            }
            if (!aiDraftsChecked) {
                missing.add(MISSING_AI_DRAFTS);
            }
            if (!pinyinComplete) {
                missing.add(MISSING_PINYIN);
            }
            return new AdminClassResponses.Checklist(
                    videoAdded,
                    keyPhrasesAdded,
                    activitiesComplete,
                    quizReady,
                    pinyinComplete,
                    List.copyOf(missing));
        }
    }

    private static boolean readyQuestion(AdminClassResponses.Question question) {
        QuizQuestionType type = question.type();
        if ((type.needsAudio() && !LessonQuizEditor.isWebLink(question.audioUrl()))
                || (type.needsImage() && !LessonQuizEditor.isWebLink(question.imageUrl()))) {
            return false;
        }
        if (!type.isOptionBased()) {
            return notBlank(question.correctAnswerText());
        }
        // Recheck older drafts that may predate the current editor validation.
        List<AdminClassResponses.QuestionOption> options = question.options();
        if (type == QuizQuestionType.TRUE_FALSE ? options.size() != 2 : options.size() < 2) {
            return false;
        }
        return options.stream().filter(AdminClassResponses.QuestionOption::correct).count() == 1
                && TextUtils.hasDistinctOptionLabels(options.stream().map(AdminClassResponses.QuestionOption::text).toList());
    }

    private static boolean activityHasMaterial(AdminClassResponses.Activity activity, boolean keyPhrasesAdded) {
        return switch (activity.type()) {
            case FLASHCARDS -> !activity.cards().isEmpty() || keyPhrasesAdded;
            case TRACING -> !activity.characters().isEmpty();
            case MATCHING -> LessonActivityEditor.matchingChoiceProblem(activity.pairs()) == null;
        };
    }

    private static boolean notBlank(String value) {
        return !TextUtils.isBlankOrSpaces(value);
    }
}
