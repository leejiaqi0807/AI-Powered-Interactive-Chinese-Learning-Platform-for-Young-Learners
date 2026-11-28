package com.example.aichinese.entity.enums;

/**
 * The skill a level check question tests, in the order the check asks them; the level-check result returns
 * {@code newSkills} (skills needing work), while the saved learning plan exposes both {@code knownSkills} and
 * {@code newSkills}.
 */
public enum LevelCheckSkill {

    VOCABULARY,

    LISTENING,

    CHARACTERS,

    NUMBERS,

    PINYIN,

    GRAMMAR,

    SENTENCES,

    IDIOMS
}
