package com.example.aichinese.entity.base;

import com.example.aichinese.entity.Lesson;

import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.MappedSuperclass;
import lombok.Getter;
import lombok.Setter;

/**
 * A practice activity type that a class lesson can hold (flashcards, character tracing or matching). A lesson has at
 * most one activity of each type, listed in the type's fixed slot order ({@code ClassActivityType#lessonPosition}). An
 * activity of a lesson revision remembers the published activity it was copied from, so publishing updates that
 * activity and preserves students' completions.
 */
@Getter
@Setter
@MappedSuperclass
public abstract class LessonActivity extends PracticeActivityContent {

    /** The class lesson this activity belongs to; null for a practice-library set. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "lesson_id")
    private Lesson lesson;

    /** Resolve the class lock before fetching a possibly changing lesson. */
    public Long lessonId() {
        return lesson == null ? null : lesson.entityId();
    }

    public abstract LessonActivity getRevisionSource();

    /** Identifier of the published activity this working-copy activity was copied from; null otherwise. */
    public Long getRevisionSourceId() {
        LessonActivity source = getRevisionSource();
        return source == null ? null : source.entityId();
    }
}
