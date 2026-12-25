package com.example.aichinese.config.seed;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.support.ApiIntegrationTest;

/** Recreate earlier installations inside a rolled-back transaction, including any edits made by an admin. */
@Transactional
class PlatformContentSeederTests extends ApiIntegrationTest {

    @Autowired
    private PlatformContentSeeder seeder;

    @BeforeEach
    void beforeAdvancedContentUpgrade() {
        jdbc.update("delete from system_settings where setting_key = 'seed_hsk_3_4_v1'");
    }

    @Test
    void anEightUnitInstallationKeepsItsOriginalUnitsAndGainsTheAdvancedLessons() {
        String advancedUnits = "select id from learn_units where position >= 9";
        String advancedLessons = "select id from learn_lessons where unit_id in (" + advancedUnits + ")";
        jdbc.update("delete from learn_lesson_completions where lesson_id in (" + advancedLessons + ")");
        jdbc.update("delete from learn_questions where lesson_id in (" + advancedLessons + ")");
        jdbc.update("delete from learn_lessons where unit_id in (" + advancedUnits + ")");
        jdbc.update("delete from learn_unit_phrases where unit_id in (" + advancedUnits + ")");
        jdbc.update("delete from learn_units where position >= 9");
        List<Long> originals = unitIds();
        assertThat(originals).hasSize(8);

        seeder.run();

        List<Long> upgraded = unitIds();
        assertThat(upgraded).hasSize(12);
        assertThat(upgraded.subList(0, 8)).containsExactlyElementsOf(originals);
        assertThat(jdbc.queryForList("""
                select l.title from learn_lessons l join learn_units u on u.id = l.unit_id
                where u.position >= 9 and exists (select 1 from learn_questions q where q.lesson_id = l.id)
                order by u.position, l.position
                """, String.class)).containsExactlyElementsOf(LearnPathContent.units().stream()
                .filter(unit -> unit.number() >= 9)
                .flatMap(unit -> unit.lessons().stream())
                .map(LearnPathContent.LessonSpec::title).toList());
        assertThat(jdbc.queryForList("""
                select origin.position from learn_questions q
                join learn_lessons l on l.id = q.lesson_id
                join learn_units u on u.id = l.unit_id
                left join learn_units origin on origin.id = q.source_unit_id
                where l.lesson_kind = 'CHECKPOINT' and u.position = 10 order by q.position
                """, Integer.class)).containsExactly(9, 9, 9, 9, 10, 10, 10, 10, 10, 10);

        seeder.run();
        assertThat(unitIds()).containsExactlyElementsOf(upgraded);
    }

    @Test
    void customAdvancedUnitsAndExistingQuestionBandsArePreserved() {
        jdbc.update("update learn_units set title = 'Our own course' where position = 9");
        List<Long> originals = unitIds();
        reclassifyIntermediateQuestions();
        List<Long> existing = questionIds();
        int missing = (int) LevelCheckContent.questions().stream()
                .filter(question -> question.level() == LevelCheckLevel.INTERMEDIATE).count();

        seeder.run();

        assertThat(unitIds()).containsExactlyElementsOf(originals);
        assertThat(jdbc.queryForObject("select title from learn_units where position = 9", String.class))
                .isEqualTo("Our own course");
        List<Long> upgraded = questionIds();
        assertThat(upgraded).hasSize(existing.size() + missing).containsAll(existing);
        assertThat(jdbc.queryForObject("""
                select count(*) from level_check_questions where mandarin_level = 'INTERMEDIATE'
                """, Integer.class)).isEqualTo(missing);

        // Once the upgrade is recorded, a later reclassification belongs to the admin.
        reclassifyIntermediateQuestions();
        seeder.run();
        assertThat(questionIds()).containsExactlyElementsOf(upgraded);
    }

    private void reclassifyIntermediateQuestions() {
        assertThat(jdbc.update("""
                update level_check_questions set mandarin_level = 'BEGINNER_2' where mandarin_level = 'INTERMEDIATE'
                """)).isPositive();
    }

    private List<Long> unitIds() {
        return jdbc.queryForList("select id from learn_units order by position", Long.class);
    }

    private List<Long> questionIds() {
        return jdbc.queryForList("select id from level_check_questions order by id", Long.class);
    }
}
