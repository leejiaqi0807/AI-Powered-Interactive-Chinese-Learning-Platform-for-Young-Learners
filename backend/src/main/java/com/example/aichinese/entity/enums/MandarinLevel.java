package com.example.aichinese.entity.enums;

import java.util.Arrays;

/** Placement bands. Pre-HSK and HSK 1 both use the first path level. */
public enum MandarinLevel {
    NEW_TO_MANDARIN(0),
    BEGINNER_1(1),
    BEGINNER_2(2),
    ELEMENTARY(3),
    INTERMEDIATE(4);

    private final int hsk;

    MandarinLevel(int hsk) {
        this.hsk = hsk;
    }

    public int hsk() {
        return hsk;
    }

    /** Pre-HSK learners start with the first band in both Learn and Practice. */
    public int pathLevel() {
        return Math.max(1, hsk);
    }

    /** Path levels have the numbers of the HSK levels. Any level after the last band still counts as that band. */
    public static MandarinLevel forPathLevel(int level) {
        return Arrays.stream(values()).filter(band -> band.hsk == level).findFirst().orElse(INTERMEDIATE);
    }
}
