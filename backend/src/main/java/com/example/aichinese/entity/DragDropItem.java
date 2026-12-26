package com.example.aichinese.entity;

import com.example.aichinese.entity.base.BaseEntity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

/**
 * One sentence to build in a Drag &amp; Drop set: {@code dragText} holds its tiles in order separated by spaces,
 * {@code targetZone} what the sentence means (the prompt the student builds it from), {@code distractors} extra tiles
 * that do not belong in it, separated by spaces too.
 */
@Getter
@Setter
@Entity
@Table(name = "drag_drop_items")
public class DragDropItem extends BaseEntity {

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "drag_drop_activity_id", nullable = false, updatable = false)
    private DragDropActivity dragDropActivity;

    @Column(name = "drag_text", nullable = false, length = 500)
    private String dragText;

    @Column(name = "target_zone", nullable = false, length = 200)
    private String targetZone;

    @Column(name = "pinyin", length = 255)
    private String pinyin;

    @Column(name = "distractors", length = 255)
    private String distractors;

    @Column(name = "sort_order", nullable = false)
    private Integer sortOrder = 0;
}
