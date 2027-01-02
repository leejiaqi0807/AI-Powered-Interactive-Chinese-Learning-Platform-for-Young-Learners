package com.example.aichinese.service.learn;

import java.io.IOException;
import java.util.Map;

import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/** One delayed change of context per authored scenario. An edited or custom class uses its own phrases. */
@Component
public class TransferVariants {
    public record Variant(String model, String prompt, String answer, String pinyin) {}

    private final Map<String, Variant> variants;

    public TransferVariants(ObjectMapper mapper) throws IOException {
        try (var stream = new ClassPathResource("courses/transfer-v2.json").getInputStream()) {
            variants = mapper.readValue(stream, new TypeReference<>() {});
        }
    }

    Variant forModel(String title, String firstLine) {
        Variant variant = variants.get(title);
        return variant != null && variant.model().equals(firstLine) ? variant : null;
    }
}
