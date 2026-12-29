package com.example.aichinese.dto.classes;

import java.time.LocalDateTime;
import java.util.List;

import com.example.aichinese.dto.content.LearningCategoryResponse;
import com.example.aichinese.entity.enums.ClassActivityType;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.QuizQuestionType;

/**
 * Admin › Content › Classes: the list of classes and lessons, the class page (units and lessons, details) and the lesson
 * editor. Statuses are the stored content statuses: DRAFT, PUBLISHED or ARCHIVED.
 */
public final class AdminClassResponses {

    private AdminClassResponses() {
    }

    /**
     * One row of the Classes list: a class ({@code classId} is its own id and {@code classTitle} null) or a lesson
     * (with its class). {@code updatedAt} of a lesson includes its unpublished changes, which
     * {@code hasUnpublishedChanges} names as on the class page.
     */
    public record ContentRow(
            String type,
            Long id,
            String title,
            Long classId,
            String classTitle,
            String status,
            LocalDateTime updatedAt,
            boolean hasUnpublishedChanges) {

        public ContentRow withoutChanges() {
            return new ContentRow(type, id, title, classId, classTitle, status, updatedAt, false);
        }
    }

    /** The version also identifies edits that leave the lesson's title and publication status unchanged. */
    public record LessonRow(Long id, String title, ContentStatus status, boolean hasUnpublishedChanges, LocalDateTime updatedAt) {
    }

    /** A unit of the class, with its lessons in order (archived ones included). */
    public record Unit(Long id, String title, List<LessonRow> lessons, LocalDateTime updatedAt) {
    }

    /**
     * The class page, its units in order. {@code lessonCount} counts the lessons that are not archived.
     * {@code learnersJoined}: the learners in the class now. {@code canPublish}: a draft class with 2 units holding
     * published lessons and 4 to 6 published lessons in all.
     */
    public record ClassPage(
            Long id,
            String title,
            String description,
            LearningCategoryResponse category,
            Integer bestAfterUnit,
            ContentStatus status,
            int lessonCount,
            long learnersJoined,
            List<Unit> units,
            boolean canPublish,
            String detailsRevision,
            LocalDateTime updatedAt) {
    }

    // Lesson editor

    /**
     * An uploaded recording has a {@code streamPath}, a video from elsewhere its {@code externalUrl}.
     * A working copy has its own stream id and retains the original {@code sourceVideoId} until replacement.
     */
    public record Video(Long id, String title, String externalUrl, String streamPath, Integer durationSeconds,
            Long sourceVideoId) {
    }

    /**
     * One of the lesson's 3 activity slots ({@code type} FLASHCARDS, TRACING or MATCHING): a lesson has exactly one
     * activity of each type, which the editor fills and edits. Flashcards have their {@code cards} (Chinese · Pinyin ·
     * Meaning; when empty, learners review the lesson's key phrases).
     */
    public record Activity(
            ClassActivityType type,
            Long id,
            String title,
            int number,
            List<LessonResponses.TraceCharacter> characters,
            List<LessonResponses.KeyPhrase> pairs,
            List<LessonResponses.KeyPhrase> cards) {
    }

    /** An answer of a quiz question; {@code feedback} is what a learner who picks it reads in the review, or null. */
    public record QuestionOption(Long id, String text, boolean correct, String feedback) {
    }

    /**
     * A quiz question. {@code aiDraft}: taken from the AI quiz draft and not checked yet; an admin keeps it as it is
     * ({@code POST .../questions/{questionId}/keep}) or edits it, and the lesson is not published before.
     */
    public record Question(
            Long id,
            int number,
            QuizQuestionType type,
            String text,
            int points,
            String correctAnswerText,
            String explanation,
            String hint,
            String audioUrl,
            String imageUrl,
            List<QuestionOption> options,
            boolean aiDraft) {
    }

    /**
     * The lesson's quiz. {@code hintsAllowed} is "Allow SparkBot hints"; {@code questionsLocked} once learners have
     * submitted attempts (the questions they answered stay as they are). {@code correctionsWaiting}: question changes
     * saved before that can no longer go live here; a copy of the lesson takes them over.
     */
    public record Quiz(
            Long id, boolean hintsAllowed, boolean questionsLocked, boolean correctionsWaiting, List<Question> questions) {
    }

    /**
     * What publishing needs, on the version the editor shows: a video, key phrases, all 3 activities, a quiz of exactly
     * 5 questions each with a correct answer, no unchecked AI draft question, and pinyin for every new word.
     * {@code missing} names what is not there yet, in that order: VIDEO, KEY_PHRASES, ACTIVITIES, QUIZ, AI_DRAFTS,
     * PINYIN (empty when the lesson is complete).
     */
    public record Checklist(
            boolean videoAdded,
            boolean keyPhrasesAdded,
            boolean activitiesComplete,
            boolean quizReady,
            boolean pinyinComplete,
            List<String> missing) {
    }

    public record UnitOption(Long id, String title) {
    }

    /**
     * The lesson editor. Content comes from the working copy: the lesson itself while it was never published, or its
     * unpublished changes once it is (learners keep the published lesson until those are published).
     * {@code editable}: neither the lesson nor its class is archived. {@code classFull}: the lesson is not live, and its
     * live class already has as many published lessons as it can.
     */
    public record LessonEditor(
            Long lessonId,
            Long classId,
            String classTitle,
            ContentStatus classStatus,
            Long unitId,
            String unitTitle,
            List<UnitOption> units,
            ContentStatus status,
            boolean hasUnpublishedChanges,
            boolean editable,
            boolean classFull,
            String title,
            List<LessonResponses.KeyPhrase> keyPhrases,
            Video video,
            long videoUploadMaxBytes,
            List<Activity> activities,
            Quiz quiz,
            Checklist checklist,
            LocalDateTime updatedAt) {
    }
}
