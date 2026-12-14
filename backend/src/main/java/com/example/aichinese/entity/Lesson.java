package com.example.aichinese.entity;

import org.hibernate.annotations.Check;

import com.example.aichinese.entity.base.PublishableContent;
import com.example.aichinese.entity.enums.ContentStatus;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.Getter;
import lombok.Setter;

/** A lesson of a unit. The {@code @Check} mirrors V1 so the Hibernate-built test and demo schemas enforce it too. */
@Getter
@Setter
@Entity
@Check(name = "chk_lessons_status_before_archive", constraints = "(content_status = 'ARCHIVED'"
        + " and status_before_archive is not null and status_before_archive in ('DRAFT', 'PUBLISHED'))"
        + " or (content_status <> 'ARCHIVED' and status_before_archive is null)")
@Table(name = "lessons", indexes = {
        @Index(name = "idx_lessons_status_updated", columnList = "content_status,updated_at"),
        @Index(name = "idx_lessons_module_position", columnList = "module_id,unit_position")
}, uniqueConstraints = {
        @UniqueConstraint(name = "uk_lessons_revision_of", columnNames = "revision_of_lesson_id")
})
public class Lesson extends PublishableContent {

    /** The unit the lesson (or its working copy) belongs to. */
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "module_id", nullable = false)
    private LearningModule module;

    @Column(name = "summary", length = 1000)
    private String summary;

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
