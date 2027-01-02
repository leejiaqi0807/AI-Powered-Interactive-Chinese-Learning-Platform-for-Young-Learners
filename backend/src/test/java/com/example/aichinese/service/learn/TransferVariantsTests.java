package com.example.aichinese.service.learn;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.util.HashSet;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

import tools.jackson.databind.ObjectMapper;

class TransferVariantsTests {
    @Test
    void eachPublishedSceneHasItsOwnDelayedPromptAndEditsDoNotInheritIt() throws IOException {
        var mapper = new ObjectMapper();
        var variants = new TransferVariants(mapper);
        var seen = new HashSet<String>();
        try (var stream = new ClassPathResource("courses/scenes-v2.json").getInputStream()) {
            for (var course : mapper.readTree(stream)) {
                for (var scene : course.required("sections")) {
                    String name = scene.required("title").asString();
                    assertThat(seen.add(name)).isTrue();
                    var first = scene.required("words").required(0).required("chinese").asString();
                    var item = variants.forModel(name, first);
                    assertThat(item).isNotNull();
                    assertThat(item.prompt()).containsOnlyOnce("____");
                    assertThat(item.answer()).isNotBlank();
                    assertThat(item.pinyin()).isNotBlank();
                    assertThat(variants.forModel(name, "edited")).isNull();
                }
            }
        }
        assertThat(seen).hasSize(118);
        assertThat(variants.forModel("custom", "你好")).isNull();
    }
}
