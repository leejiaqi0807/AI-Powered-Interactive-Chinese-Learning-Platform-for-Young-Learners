package com.example.aichinese.entity;

import java.time.LocalDateTime;

import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import com.example.aichinese.entity.base.BaseEntity;
import com.example.aichinese.entity.enums.PracticeCheckType;
import com.example.aichinese.entity.value.PronunciationFeedback;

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

/**
 * A pronunciation or handwriting practice check score saved for a student. Only the student sees it, and only the
 * scored result is persisted: the recording or photo is held in memory while scored (via Tencent SOE for pronunciation
 * or the configured multimodal AI provider for handwriting). A pronunciation check carries its structured acoustic
 * feedback in {@code pronunciation}. {@code tips} holds one "what to work on" point per line. {@code deletedAt} is
 * set while a deleted check can still be brought back (the Undo of Delete): it is hidden from the student's list then,
 * and purged once the Undo window has passed.
 */
@Getter
@Setter
@Entity
@Table(name = "ai_practice_checks")
public class AiPracticeCheck extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "student_user_id", nullable = false, updatable = false)
    private User studentUser;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "lesson_id", updatable = false)
    private Lesson lesson;

    @Enumerated(EnumType.STRING)
    @Column(name = "check_type", nullable = false, updatable = false, length = 20)
    private PracticeCheckType checkType;

    @Column(name = "target_text", nullable = false, updatable = false, length = 100)
    private String targetText;

    @Column(name = "score", nullable = false, updatable = false)
    private int score;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "pronunciation", updatable = false)
    private PronunciationFeedback pronunciation;

    @Column(name = "headline", nullable = false, updatable = false, length = 200)
    private String headline;

    @Column(name = "feedback", updatable = false, length = 1000)
    private String feedback;

    @Column(name = "tips", updatable = false, length = 2000)
    private String tips;

    @Column(name = "deleted_at")
    private LocalDateTime deletedAt;
}
