package com.example.aichinese.config;

import static org.assertj.core.api.Assertions.assertThat;
import org.junit.jupiter.api.Test;
import org.springframework.util.ClassUtils;

class ApiDocsProfileTests {
    @Test
    void noSwaggerRuntimeOrGeneratedDocsInAnyProfile() {
        for (String name : new String[]{"org.springdoc.core.configuration.SpringDocConfiguration",
                "org.springdoc.webmvc.ui.SwaggerWelcomeWebMvc", "com.example.aichinese.config.OpenApiConfig"}) {
            assertThat(ClassUtils.isPresent(name, getClass().getClassLoader())).as(name).isFalse();
        }
    }
}
