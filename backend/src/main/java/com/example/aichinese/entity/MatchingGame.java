package com.example.aichinese.entity;

import com.example.aichinese.entity.base.LessonActivity;

import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@Entity
@Table(name = "matching_games")
public class MatchingGame extends LessonActivity {

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "revision_source_id")
    private MatchingGame revisionSource;
}
