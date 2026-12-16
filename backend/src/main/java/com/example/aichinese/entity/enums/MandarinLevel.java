package com.example.aichinese.entity.enums;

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

    public static MandarinLevel forPathLevel(int level) {
        return switch (level) {
            case 1 -> BEGINNER_1;
            case 2 -> BEGINNER_2;
            case 3 -> ELEMENTARY;
            default -> level > 3 ? INTERMEDIATE : NEW_TO_MANDARIN;
        };
    }
}
