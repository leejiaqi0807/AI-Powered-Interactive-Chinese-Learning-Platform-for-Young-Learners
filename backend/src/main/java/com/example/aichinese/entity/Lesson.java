package com.example.aichinese.entity;

import com.example.aichinese.entity.base.PublishableContent;
import com.example.aichinese.entity.enums.ContentStatus;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

/** A lesson of a unit. */
@Getter
@Setter
@Entity
@Table(name = "lessons")
public class Lesson extends PublishableContent {

    /** The unit the lesson (or its working copy) belongs to. */
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "module_id", nullable = false)
    private LearningModule module;

    /** Order of the lesson inside its unit. */
    @Column(name = "unit_position", nullable = false)
    private Integer unitPosition = 0;

    /** Status (draft or published) before the lesson was archived, so a restore returns it there; null otherwise. */
    @Enumerated(EnumType.STRING)
    @Column(name = "status_before_archive", length = 30)
    private ContentStatus statusBeforeArchive;

    /**
     * Set on the working copy of a published lesson: an admin edits the copy while learners keep the published lesson,
     * and publishing applies the copy to it (see LessonRevisionService). Never set on a lesson learners see.
     */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "revision_of_lesson_id")
    private Lesson revisionOf;
}
