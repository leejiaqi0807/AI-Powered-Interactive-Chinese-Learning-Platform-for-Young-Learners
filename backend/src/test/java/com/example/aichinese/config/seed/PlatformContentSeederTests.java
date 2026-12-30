package com.example.aichinese.config.seed;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.support.ApiIntegrationTest;

@Transactional
class PlatformContentSeederTests extends ApiIntegrationTest {

    @Autowired
    private PlatformContentSeeder seeder;

    @Test
    void aRestartKeepsTheUnitsAndQuestionsAsTheAdminsLeftThem() {
        assertThat(jdbc.update("update learn_units set title = 'Our own course' where position = 9")).isOne();
        assertThat(jdbc.update("""
                update level_check_questions set mandarin_level = 'BEGINNER_2' where mandarin_level = 'INTERMEDIATE'
                """)).isPositive();
        List<String> units = units();
        List<String> questions = questions();

        seeder.run();

        assertThat(units()).isEqualTo(units).hasSameSizeAs(LearnPathContent.units()).contains("9 Our own course");
        assertThat(questions()).isEqualTo(questions).hasSameSizeAs(LevelCheckContent.questions());
    }

    private List<String> units() {
        return jdbc.queryForList("""
                select concat(position, ' ', title) from learn_units order by position, id
                """, String.class);
    }

    private List<String> questions() {
        return jdbc.queryForList("""
                select concat(id, ' ', mandarin_level) from level_check_questions order by id
                """, String.class);
    }
}
