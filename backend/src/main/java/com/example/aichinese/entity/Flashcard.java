package com.example.aichinese.entity;

import com.example.aichinese.entity.base.LessonActivity;

import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.ForeignKey;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "flashcards", indexes = {
        @Index(name = "idx_flashcards_status_updated", columnList = "content_status,updated_at")
})
public class Flashcard extends LessonActivity {

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "revision_source_id", foreignKey = @ForeignKey(name = "fk_flashcards_revision_source"))
    private Flashcard revisionSource;

    @Override
    public Long getRevisionSourceId() {
        return revisionSource == null ? null : revisionSource.entityId();
    }
}
