package com.example.aichinese.config.seed;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.util.HashSet;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.seed.CourseLibrarySeeder.Course;
import com.example.aichinese.config.seed.CourseLibrarySeeder.Word;
import com.fasterxml.jackson.databind.ObjectMapper;

class CourseLibraryTests {

    @Test
    void everyChapterHasCompleteAndDistinctPracticeMaterial() throws IOException {
        var courses = CourseLibrarySeeder.library(new ObjectMapper());
        assertThat(courses).hasSize(7).extracting(Course::title).doesNotHaveDuplicates();
        assertThat(courses).extracting(Course::topic).containsOnly(
                "Daily life", "Study or exchange", "Personal interest", "Travel", "Work and career");
        var videos = new HashSet<String>();
        for (var course : courses) {
            assertThat(course.description()).isNotBlank();
            assertThat(course.bestAfterUnit()).isBetween(1, 6);
            assertThat(course.units()).hasSize(2);
            for (var unit : course.units()) {
                assertThat(unit.lessons()).hasSize(2);
                for (var lesson : unit.lessons()) {
                    var video = lesson.video();
                    assertThat(video.id()).matches("[a-zA-Z0-9_-]{11}");
                    assertThat(videos.add(video.id())).as(lesson.title()).isTrue();
                    assertThat(video.author()).isNotBlank();
                    assertThat(video.seconds()).isPositive();
                    assertThat(lesson.pairs()).hasSize(4).extracting(Word::pinyin).doesNotHaveDuplicates();
                    assertThat(lesson.pairs()).extracting(Word::chinese).doesNotHaveDuplicates();
                    assertThat(lesson.pairs()).extracting(Word::meaning).doesNotHaveDuplicates();
                    assertThat(lesson.trace()).hasSize(2).allSatisfy(word ->
                            assertThat(word.chinese()).matches("\\p{IsHan}"));
                    assertThat(lesson.phrases()).hasSize(5).extracting(Word::meaning).doesNotHaveDuplicates();
                    assertThat(lesson.phrases()).extracting(Word::chinese).doesNotHaveDuplicates()
                            .contains(lesson.scenario().answer(), lesson.gap().sentence());
                    assertThat(lesson.gap().sentence()).containsOnlyOnce(lesson.gap().answer());
                    assertThat(lesson.scenario().prompt()).isNotBlank();
                    assertThat(lesson.scenario().explanation()).isNotBlank();
                }
            }
        }
    }
}
