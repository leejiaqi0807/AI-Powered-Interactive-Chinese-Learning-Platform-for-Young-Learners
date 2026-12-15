package com.example.aichinese.service.classes;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.entity.TracingExercise;

class TracingCharactersTests {

    @Test
    void aSeparatorTypedInAValueDoesNotShiftTheRowsAfterIt() {
        TracingExercise exercise = new TracingExercise();

        TracingCharacters.write(exercise, List.of(
                new ClassRequests.TraceCharacter("你", "nǐ|ní", "you|thou"),
                new ClassRequests.TraceCharacter("好", "hǎo", "good")));

        assertThat(TracingCharacters.read(exercise)).containsExactly(
                new LessonResponses.TraceCharacter("你", "nǐ/ní", "you/thou"),
                new LessonResponses.TraceCharacter("好", "hǎo", "good"));
    }

    @Test
    void revisionComparisonMatchesStorageForSupplementaryCharactersAndTrailingBlanks() {
        var rows = List.of(
                new ClassRequests.TraceCharacter("𠀀", "hē|hè", "first"),
                new ClassRequests.TraceCharacter("好", "hǎo", null));
        TracingExercise exercise = new TracingExercise();
        TracingCharacters.write(exercise, rows);

        assertThat(exercise.getTargetCharacter()).isEqualTo("𠀀好");
        assertThat(exercise.getPinyin()).isEqualTo("hē/hè|hǎo");
        assertThat(exercise.getMeaning()).isEqualTo("first|");
        assertThat(TracingCharacters.read(exercise)).isEqualTo(TracingCharacters.normalize(rows));
    }

    @Test
    void anEmptyValueKeepsItsPlace() {
        TracingExercise exercise = new TracingExercise();

        TracingCharacters.write(exercise, List.of(
                new ClassRequests.TraceCharacter("你", null, ""),
                new ClassRequests.TraceCharacter("好", "hǎo", "good")));

        assertThat(TracingCharacters.read(exercise)).containsExactly(
                new LessonResponses.TraceCharacter("你", null, null),
                new LessonResponses.TraceCharacter("好", "hǎo", "good"));
    }
}
