package com.example.aichinese.entity.enums;

/** Plan levels in ascending order. The adaptive question bank covers the first two HSK levels. */
public enum MandarinLevel {

    NEW_TO_MANDARIN,

    BEGINNER_1,

    BEGINNER_2,

    ELEMENTARY,

    INTERMEDIATE;

    /** Highest applicable question bank for a retake, independent of the learner's saved level. */
    public MandarinLevel checkStart() {
        return switch (this) {
            case ELEMENTARY, INTERMEDIATE -> BEGINNER_2;
            default -> this;
        };
    }
}
