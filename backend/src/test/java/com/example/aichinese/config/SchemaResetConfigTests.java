package com.example.aichinese.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.List;
import java.util.Map;

import javax.sql.DataSource;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.util.TestPropertyValues;

class SchemaResetConfigTests {

    private final DataSource dataSource = mock(DataSource.class);
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(SchemaResetConfig.class)
            .withBean(DataSource.class, () -> dataSource);

    @Test
    void resetIsNeverRegisteredForPersistentProfiles() {
        for (String profile : new String[] { "default", "local", "prod", "production" }) {
            runner.withPropertyValues("spring.profiles.active=" + profile, "TEST_DB_NAME=scratch")
                    .run(context -> {
                        assertThat(context).hasNotFailed();
                        assertThat(context).doesNotHaveBean(SchemaResetConfig.SchemaReset.class);
                        verifyNoInteractions(dataSource);
                    });
        }
    }

    @Test
    void testDatabaseTakesPrecedenceForDemoSeederTests() {
        runner.withPropertyValues("spring.profiles.active=demo,test,demo-test", "DEMO_DB_NAME=sample", "TEST_DB_NAME=scratch")
                .run(context -> assertThat(context.getBean(SchemaResetConfig.SchemaReset.class).database()).isEqualTo("scratch"));
    }

    @Test
    void productionCannotBeCombinedWithADisposableProfile() {
        for (String profile : new String[] { "prod", "production" }) {
            refuses("Production cannot run with", "spring.profiles.active=test," + profile);
        }
    }

    @Test
    void rejectsProtectedDatabasesAndAlternateSchemaCreation() {
        for (String database : new String[] { "ai_chinese_learning", "App_Data", "mysql", "sys",
                "information_schema", "performance_schema" }) {
            refuses("Refusing to empty protected database", "spring.profiles.active=test",
                    "DB_NAME=app_data", "TEST_DB_NAME=" + database);
        }
        refuses("spring.jpa.hibernate.ddl-auto", "spring.profiles.active=demo", "spring.jpa.hibernate.ddl-auto=create");
        refuses("spring.flyway.enabled", "spring.profiles.active=test", "spring.flyway.enabled=false");
        refuses("separate databases", "spring.profiles.active=demo", "TEST_DB_NAME=scratch", "DEMO_DB_NAME=Scratch");
    }

    @Test
    void allProfilesRequireFlywayAndNonDestructiveHibernateSettings() {
        for (String profile : List.of("default", "local", "demo", "test")) {
            String active = "spring.profiles.active=" + profile;
            refuses("validate-on-migrate", active, "spring.flyway.validate-on-migrate=false");
            refuses("baseline-on-migrate", active, "spring.flyway.baseline-on-migrate=true");
            refuses("hbm2ddl.auto", active, "spring.jpa.properties.hibernate.hbm2ddl.auto=create");
            refuses("schema-generation.database.action", active,
                    "spring.jpa.properties.jakarta.persistence.schema-generation.database.action=drop-and-create");
        }
    }

    @Test
    void refusesSeparateFlywayTargetsBeforeDroppingTables() {
        var reset = new SchemaResetConfig.SchemaReset(dataSource, "scratch");
        for (var config : List.of(
                Flyway.configure().dataSource(mock(DataSource.class)),
                Flyway.configure().dataSource(dataSource).defaultSchema("other"),
                Flyway.configure().dataSource(dataSource).schemas("other"))) {
            var flyway = config.load();
            assertThatThrownBy(() -> reset.migrate(flyway)).isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("isolated demo/test datasource");
        }
        verifyNoInteractions(dataSource);
    }

    private void refuses(String message, String... properties) {
        runner.withUserConfiguration(DatasourceGuard.class).withPropertyValues(properties).run(context -> {
            assertThat(context).hasFailed().getFailure().rootCause()
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining(message);
            verifyNoInteractions(dataSource);
        });
    }

    @Test
    void whitespaceOnlyDatabaseFailsAtStartup() {
        runner.withInitializer(ctx -> TestPropertyValues.of(Map.of(
                        "TEST_DB_NAME", "   ", "spring.profiles.active", "test")).applyTo(ctx))
                .run(context -> assertThat(context).hasFailed().getFailure().rootCause()
                        .hasMessageContaining("database name must be nonblank"));
        verifyNoInteractions(dataSource);
    }
}
