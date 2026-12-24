package com.example.aichinese.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.flyway.FlywayProperties;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.FileSystemResource;
import org.springframework.test.context.ActiveProfiles;

import com.example.aichinese.support.DemoProfileTest;

/** Every profile uses the same Flyway schema and Hibernate validation. */
class DatabaseMigrationConfigurationTests {

    private static final Path APPLICATION_YML = Path.of("src/main/resources/application.yml");
    private static final Path APPLICATION_LOCAL_YML = Path.of("src/main/resources/application-local.yml");
    private static final Path APPLICATION_DEMO_YML = Path.of("src/main/resources/application-demo.yml");
    private static final Path APPLICATION_TEST_YML = Path.of("src/test/resources/application-test.yml");
    private static final Path APPLICATION_DEMO_TEST_YML = Path.of("src/test/resources/application-demo-test.yml");

    private final YamlPropertySourceLoader yamlLoader = new YamlPropertySourceLoader();

    @Test
    void runtimeProfilesUseFlywayWithHibernateValidationOnly() throws IOException {
        List<PropertySource<?>> appDocs = loadYamlDocuments(APPLICATION_YML);
        List<PropertySource<?>> localDocs = loadYamlDocuments(APPLICATION_LOCAL_YML);

        assertSchemaStrategy(APPLICATION_YML, appDocs, true);
        PropertySource<?> baseApp = appDocs.getFirst();
        assertThat(baseApp.getProperty("spring.datasource.username")).isEqualTo("${DB_USERNAME:}");
        assertThat(baseApp.getProperty("spring.datasource.password")).isEqualTo("${DB_PASSWORD:}");
        assertThat(String.valueOf(baseApp.getProperty("spring.datasource.url")))
                .contains("connectionTimeZone=${DB_CONNECTION_TIME_ZONE:%2B08:00}",
                        "forceConnectionTimeZoneToSession=true", "useUnicode=true", "characterEncoding=utf8");

        PropertySource<?> prodDoc = appDocs.stream()
                .filter(doc -> "prod | production".equals(doc.getProperty("spring.config.activate.on-profile")))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Missing prod | production document in application.yml"));
        assertThat(String.valueOf(prodDoc.getProperty("spring.datasource.url")))
                .contains("sslMode=${DB_SSL_MODE:REQUIRED}&allowPublicKeyRetrieval=false",
                        "connectionTimeZone=${DB_CONNECTION_TIME_ZONE:%2B08:00}",
                        "forceConnectionTimeZoneToSession=true");

        PropertySource<?> localDoc = localDocs.getFirst();
        assertThat(localDoc.getProperty("spring.config.activate.on-profile")).isEqualTo("local");
        assertThat(localDoc.getProperty("spring.datasource.username")).isEqualTo("${DB_USERNAME:aichinese_app}");
        assertThat(localDoc.getProperty("spring.datasource.password"))
                .isEqualTo("${DB_PASSWORD:replace-with-a-strong-application-db-password}");
        assertThat(localDoc.getProperty("server.address")).isEqualTo("127.0.0.1");
        assertThat(localDoc.getProperty("app.security.jwt.secret"))
                .isEqualTo("${JWT_SECRET:LocalDevelopmentOnlyJwtSecret1234567890AB}");
        assertSchemaStrategy(APPLICATION_LOCAL_YML, localDocs, false);
    }

    /** The demo and test profiles rebuild isolated databases using the shared schema. */
    @Test
    void rebuiltProfilesUseTheirOwnDatabases() throws IOException {
        List<PropertySource<?>> demoDocs = loadYamlDocuments(APPLICATION_DEMO_YML);
        PropertySource<?> demoDoc = demoDocs.getFirst();
        assertThat(demoDoc.getProperty("spring.config.activate.on-profile")).isEqualTo("demo");
        assertThat(String.valueOf(demoDoc.getProperty("spring.datasource.url")))
                .contains("/${DEMO_DB_NAME:ai_chinese_learning_demo}?createDatabaseIfNotExist=true")
                .doesNotContain("DB_NAME:ai_chinese_learning}");
        assertSchemaStrategy(APPLICATION_DEMO_YML, demoDocs, false);

        List<PropertySource<?>> testDocs = loadYamlDocuments(APPLICATION_TEST_YML);
        PropertySource<?> testDoc = testDocs.getFirst();
        assertThat(String.valueOf(testDoc.getProperty("spring.datasource.url")))
                .contains("/${TEST_DB_NAME:ai_chinese_learning_test}?createDatabaseIfNotExist=true");
        assertSchemaStrategy(APPLICATION_TEST_YML, testDocs, false);

        // Demo seeder tests layer demo -> test -> demo-test, so demo-test must not override the test DB or schema rules.
        ActiveProfiles demoProfiles = DemoProfileTest.class.getAnnotation(ActiveProfiles.class);
        assertThat(demoProfiles).isNotNull();
        assertThat(demoProfiles.value()).containsExactly("demo", "test", "demo-test");
        List<PropertySource<?>> demoTestDocs = loadYamlDocuments(APPLICATION_DEMO_TEST_YML);
        assertSchemaStrategy(APPLICATION_DEMO_TEST_YML, demoTestDocs, false);
        assertThat(demoTestDocs).allSatisfy(doc -> assertThat(doc.getProperty("spring.datasource.url")).isNull());
    }

    /**
     * application.yml leaves these safety settings to the defaults. Boot passes its own to Flyway, and flyway-core is
     * pinned to a version Boot does not manage, so a version bump in either must not change them unnoticed.
     */
    @Test
    void flywayDefaultsKeepCleanDisabledAndValidationOn() {
        FlywayProperties boot = new FlywayProperties();
        assertThat(boot.isCleanDisabled()).isTrue();
        assertThat(boot.isValidateOnMigrate()).isTrue();
        assertThat(boot.getBaselineVersion()).isEqualTo("1");

        FluentConfiguration flyway = Flyway.configure();
        assertThat(flyway.isCleanDisabled()).isTrue();
        assertThat(flyway.isValidateOnMigrate()).isTrue();
    }

    @Test
    void keepsTheInitialSchemaAndItsOrderedUpgrades() throws IOException {
        try (var files = Files.list(Path.of("src/main/resources/db/migration"))) {
            assertThat(files.map(path -> path.getFileName().toString()).sorted())
                    .containsExactly("V10__plan_path_entry.sql", "V11__mistake_review_rotation.sql",
                            "V12__checkpoint_question_unit.sql", "V13__consistent_texts.sql",
                            "V14__support_waiting_since.sql", "V15__ai_report_item.sql", "V16__lesson_phrase_questions.sql",
                            "V1__schema.sql", "V2__support_in_app.sql", "V3__xiaomei_goal_identity.sql",
                            "V4__message_order.sql", "V5__mistake_attempt_length.sql", "V6__level_check_candidates.sql",
                            "V7__class_join_request.sql",
                            "V8__plan_self_placement.sql",
                            "V9__extend_level_check.sql");
        }
    }

    /**
     * Loads YAML through Spring's {@link YamlPropertySourceLoader} so both nested and flat dotted keys resolve
     * identically to runtime Boot binding.
     */
    private List<PropertySource<?>> loadYamlDocuments(Path profile) throws IOException {
        return yamlLoader.load(profile.getFileName().toString(), new FileSystemResource(profile));
    }

    private static void assertSchemaStrategy(
            Path profile, List<PropertySource<?>> documents, boolean requireOnFirstDoc) {
        assertThat(documents).as(profile + " YAML documents").isNotEmpty();
        for (int index = 0; index < documents.size(); index++) {
            PropertySource<?> doc = documents.get(index);
            Object actualDdl = doc.getProperty("spring.jpa.hibernate.ddl-auto");
            Object actualFlyway = doc.getProperty("spring.flyway.enabled");
            if (index == 0 && requireOnFirstDoc) {
                assertThat(actualDdl).as(profile + " doc#0 ddl-auto").isEqualTo("validate");
                assertThat(actualFlyway).as(profile + " doc#0 flyway").isEqualTo(true);
            } else {
                assertThat(actualDdl).as(profile + " doc#" + index + " ddl-auto").isIn(null, "validate");
                assertThat(actualFlyway).as(profile + " doc#" + index + " flyway").isIn(null, true);
            }
        }
    }
}
