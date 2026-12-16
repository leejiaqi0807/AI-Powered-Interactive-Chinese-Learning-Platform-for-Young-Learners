package com.example.aichinese.dto;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.List;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.plan.PlanResponses;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.PracticeType;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;

/** Polymorphic JSON serialization contract for {@link PlanResponses.WeekTask}. */
class PlanViewsSerializationTests {

    @Test
    void weekTasksSerializeKindAndRoundTrip() throws Exception {
        ObjectMapper mapper = new ObjectMapper().registerModule(new JavaTimeModule());
        List<PlanResponses.WeekTask> tasks = List.of(
                new PlanResponses.WeekTask.LearnDone("Greetings", LocalDate.of(2026, 5, 18)),
                new PlanResponses.WeekTask.LearnNext("Numbers", 4, 22L, LearnLessonKind.LESSON),
                new PlanResponses.WeekTask.Practice("At the Café", PracticeType.LISTENING, 9L),
                new PlanResponses.WeekTask.Xiaomei(true, false),
                new PlanResponses.WeekTask.ClassNext("Introductions", 32L, "Conversation", 12L));

        String serialized = mapper.writeValueAsString(tasks);
        JsonNode json = mapper.readTree(serialized);
        assertThat(json.get(0).path("kind").asText()).isEqualTo("LEARN_DONE");
        assertThat(json.get(0).path("title").asText()).isEqualTo("Greetings");
        assertThat(json.get(0).has("lessonId")).isFalse();
        assertThat(json.get(1).path("kind").asText()).isEqualTo("LEARN_NEXT");
        assertThat(json.get(1).path("lessonId").asLong()).isEqualTo(22L);
        assertThat(json.get(1).path("lessonKind").asText()).isEqualTo("LESSON");
        assertThat(json.get(2).path("kind").asText()).isEqualTo("PRACTICE");
        assertThat(json.get(2).path("practiceSetId").asLong()).isEqualTo(9L);
        assertThat(json.get(3).path("kind").asText()).isEqualTo("XIAOMEI");
        assertThat(json.get(3).path("done").asBoolean()).isTrue();
        assertThat(json.get(4).path("kind").asText()).isEqualTo("CLASS_NEXT");
        assertThat(json.get(4).path("classId").asLong()).isEqualTo(12L);

        List<PlanResponses.WeekTask> deserialized = mapper.readValue(
                serialized,
                mapper.getTypeFactory().constructCollectionType(List.class, PlanResponses.WeekTask.class));
        assertThat(deserialized).containsExactlyElementsOf(tasks);
    }
}
