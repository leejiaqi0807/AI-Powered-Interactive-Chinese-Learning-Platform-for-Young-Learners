package com.example.aichinese.service.learn;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import com.example.aichinese.dto.learn.LevelCheckNextRequest.Answer;
import com.example.aichinese.entity.LevelCheckQuestion;
import com.example.aichinese.entity.enums.LevelCheckDifficulty;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.service.learn.LevelCheckRunSigner.Grade;

class LevelCheckTrajectoryTests {
    private static final List<LevelCheckQuestion> BANK = fullBank();
    private static final int SKILLS = LevelCheckSkill.values().length;

    @ParameterizedTest
    @EnumSource(MandarinLevel.class)
    void changingOneMissToASuccessNeverLowersPlacement(MandarinLevel start) {
        MandarinLevel[] outcomes = new MandarinLevel[1 << SKILLS];
        for (int mask = 0; mask < outcomes.length; mask++) {
            outcomes[mask] = run(start, mask);
        }
        assertThat(outcomes[0]).isEqualTo(MandarinLevel.NEW_TO_MANDARIN);
        assertThat(outcomes[outcomes.length - 1]).isEqualTo(MandarinLevel.INTERMEDIATE);
        assertThat(outcomes).contains(MandarinLevel.values());
        for (int mask = 0; mask < outcomes.length; mask++) {
            for (int index = 0; index < SKILLS; index++) {
                int improved = mask | (1 << index);
                assertThat(outcomes[improved]).as("%s: answers %s, corrected skill %s", start, mask, index)
                        .isGreaterThanOrEqualTo(outcomes[mask]);
            }
        }
    }

    private static MandarinLevel run(MandarinLevel start, int mask) {
        List<Grade> grades = new ArrayList<>();
        var seen = EnumSet.noneOf(LevelCheckSkill.class);
        while (grades.size() < SKILLS && !LevelCheckService.levelIsClear(grades)) {
            LevelCheckQuestion next = LevelCheckService.pick(BANK, grades, start).orElseThrow();
            assertThat(seen.add(next.getSkill())).isTrue();
            boolean correct = (mask & (1 << grades.size())) != 0;
            grades.add(new Grade(new Answer(next.getId(), correct ? 1L : null, false),
                    next.getSkill(), next.getMandarinLevel(), correct));
        }
        var result = LevelCheckService.placement(grades, start);
        assertThat(result.answeredCount()).isBetween(3, 8);
        assertThat(result.knownSkills()).noneMatch(result.newSkills()::contains);
        return result.level();
    }

    private static List<LevelCheckQuestion> fullBank() {
        List<LevelCheckQuestion> questions = new ArrayList<>();
        for (var skill : LevelCheckSkill.values()) {
            for (var level : LevelCheckLevel.values()) {
                for (var difficulty : LevelCheckDifficulty.values()) {
                    var question = new LevelCheckQuestion();
                    question.setId(1L + questions.size());
                    question.setSkill(skill);
                    question.setMandarinLevel(level);
                    question.setDifficulty(difficulty);
                    question.setPublishStatus(PublishStatus.PUBLISHED);
                    questions.add(question);
                }
            }
        }
        return questions;
    }
}
