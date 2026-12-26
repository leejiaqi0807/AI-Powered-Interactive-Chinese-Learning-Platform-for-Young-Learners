package com.example.aichinese.config;

import static com.example.aichinese.support.ConfigFixtures.environment;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.boot.Banner;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.mock.env.MockEnvironment;

/**
 * Pins that Swagger UI and the OpenAPI JSON are switched off under the prod and production
 * profiles (application.yml) and stay available for local development and demonstrations.
 */
class ApiDocsProfileTests {

    private static final List<String> ENABLED = List.of("true", "true");
    private static final List<String> DISABLED = List.of("false", "false");

    @Test
    void apiDocsAreDisabledUnderProductionProfiles() {
        assertThat(apiDocsSettings("prod")).isEqualTo(DISABLED);
        assertThat(apiDocsSettings("production")).isEqualTo(DISABLED);
    }

    @Test
    void apiDocsStayEnabledOutsideProduction() {
        assertThat(apiDocsSettings()).isEqualTo(ENABLED);
        assertThat(apiDocsSettings("demo")).isEqualTo(ENABLED);
    }

    @Test
    void productionRefusesToStartWithEitherSwitchedOn() {
        MockEnvironment local = environment()
                .withProperty("springdoc.api-docs.enabled", "true")
                .withProperty("springdoc.swagger-ui.enabled", "true");
        new OpenApiConfig(local);

        new OpenApiConfig(prodSpringdoc("false", "false"));

        for (String nonExactFalse : List.of("true", "0", "no", "off", " false ")) {
            assertThatThrownBy(() -> new OpenApiConfig(prodSpringdoc(nonExactFalse, "false")))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("springdoc.api-docs.enabled");
            assertThatThrownBy(() -> new OpenApiConfig(prodSpringdoc("false", nonExactFalse)))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("springdoc.swagger-ui.enabled");
        }
    }

    private static MockEnvironment prodSpringdoc(String apiDocsEnabled, String swaggerUiEnabled) {
        return environment("prod")
                .withProperty("springdoc.api-docs.enabled", apiDocsEnabled)
                .withProperty("springdoc.swagger-ui.enabled", swaggerUiEnabled);
    }

    /** Loads only the application configuration files for the given profiles, isolated from host env/sysprops. */
    private static List<String> apiDocsSettings(String... profiles) {
        StandardEnvironment isolated = new StandardEnvironment() {
            @Override
            protected void customizePropertySources(MutablePropertySources propertySources) {
                // Intentionally omit systemEnvironment and systemProperties so host SPRING_PROFILES_ACTIVE
                // or SPRINGDOC_* variables cannot leak into profile contract assertions.
            }
        };
        try (ConfigurableApplicationContext context = new SpringApplicationBuilder(EmptyConfiguration.class)
                .environment(isolated)
                .web(WebApplicationType.NONE)
                .bannerMode(Banner.Mode.OFF)
                .logStartupInfo(false)
                .profiles(profiles)
                .run()) {
            Environment environment = context.getEnvironment();
            return List.of(
                    environment.getProperty("springdoc.api-docs.enabled", "true"),
                    environment.getProperty("springdoc.swagger-ui.enabled", "true"));
        }
    }

    @Configuration(proxyBeanMethods = false)
    static class EmptyConfiguration {
    }
}
