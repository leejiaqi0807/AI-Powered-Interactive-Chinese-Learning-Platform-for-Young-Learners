package com.example.aichinese.entity.enums;

/** One setup selection per level. NOT_SURE requests a signed adaptive check instead of a self-placement. */
public enum PlanSelfLevel {

    NEW_TO_MANDARIN(MandarinLevel.NEW_TO_MANDARIN),
    A_LITTLE(MandarinLevel.BEGINNER_1),
    THE_BASICS(MandarinLevel.BEGINNER_2),
    ELEMENTARY(MandarinLevel.ELEMENTARY),
    INTERMEDIATE(MandarinLevel.INTERMEDIATE),
    NOT_SURE(null);

    private final MandarinLevel selectedLevel;

    PlanSelfLevel(MandarinLevel selectedLevel) {
        this.selectedLevel = selectedLevel;
    }

    public MandarinLevel selectedLevel() {
        return selectedLevel;
    }

    public MandarinLevel checkStart() {
        return selectedLevel == null ? MandarinLevel.BEGINNER_1 : selectedLevel.checkStart();
    }
}
