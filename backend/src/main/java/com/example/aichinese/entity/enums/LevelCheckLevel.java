package com.example.aichinese.entity.enums;

/** The level a level check question belongs to (a question is never "new to Mandarin"). */
public enum LevelCheckLevel {

    BEGINNER_1(MandarinLevel.BEGINNER_1),
    BEGINNER_2(MandarinLevel.BEGINNER_2),
    ELEMENTARY(MandarinLevel.ELEMENTARY),
    INTERMEDIATE(MandarinLevel.INTERMEDIATE);

    private final MandarinLevel placement;

    LevelCheckLevel(MandarinLevel placement) {
        this.placement = placement;
    }

    public MandarinLevel placement() {
        return placement;
    }
}
