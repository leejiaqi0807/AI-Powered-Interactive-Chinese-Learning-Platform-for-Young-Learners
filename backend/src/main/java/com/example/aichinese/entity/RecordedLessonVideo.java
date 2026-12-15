package com.example.aichinese.entity;

import com.example.aichinese.entity.base.BaseEntity;
import com.example.aichinese.entity.enums.RecordedVideoSourceType;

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

@Getter
@Setter
@Entity
@Table(name = "recorded_lesson_videos")
public class RecordedLessonVideo extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "lesson_id", nullable = false)
    private Lesson lesson;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "uploaded_file_id")
    private UploadedFile uploadedFile;

    @Enumerated(EnumType.STRING)
    @Column(name = "source_type", nullable = false, length = 30)
    private RecordedVideoSourceType sourceType;

    @Column(name = "title", nullable = false, length = 200)
    private String title;

    @Column(name = "external_video_url", length = 500)
    private String externalVideoUrl;

    @Column(name = "duration_seconds")
    private Integer durationSeconds;

    /** One active video per lesson. Retired recordings keep their viewing history. */
    @Column(name = "active", nullable = false)
    private boolean active = true;

    /** On a video of a lesson revision: the published video it was copied from. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "revision_source_id")
    private RecordedLessonVideo revisionSource;

    /** Identifier of {@link #revisionSource}, readable from an uninitialized lazy proxy without hitting the database. */
    public Long getRevisionSourceId() {
        return revisionSource == null ? null : revisionSource.entityId();
    }
}
