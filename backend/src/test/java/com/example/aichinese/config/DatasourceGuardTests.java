package com.example.aichinese.config;

import static com.example.aichinese.support.ConfigFixtures.environment;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.List;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.autoconfigure.flyway.FlywayMigrationInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.mock.env.MockEnvironment;

import jakarta.persistence.EntityManagerFactory;

class DatasourceGuardTests {

    private static final String ENCRYPTED_PROD_URL = "jdbc:mysql://db.example:3306/app?sslMode=REQUIRED";

    private static MockEnvironment prodEnv(String datasourceUrl) {
        return environment("prod")
                .withProperty("spring.datasource.url", datasourceUrl)
                .withProperty("spring.datasource.password", "StrongProdDbPass123!")
                .withProperty("spring.flyway.enabled", "true")
                .withProperty("spring.flyway.baseline-on-migrate", "false")
                .withProperty("spring.jpa.hibernate.ddl-auto", "validate");
    }

    private static void assertGuardRejected(MockEnvironment env, String expectedFragment) {
        assertThatThrownBy(() -> new DatasourceGuard(env))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(expectedFragment);
    }

    @Test
    void requiresEncryptedSslModeInProd() {
        MockEnvironment local = environment()
                .withProperty("spring.datasource.url", "jdbc:mysql://localhost:3307/db?sslMode=DISABLED");
        new DatasourceGuard(local);

        new DatasourceGuard(prodEnv(ENCRYPTED_PROD_URL));

        MockEnvironment prodVerifyIdentity = prodEnv("jdbc:mysql://db.example:3306/app?sslMode=VERIFY_IDENTITY");
        prodVerifyIdentity.setActiveProfiles("production");
        new DatasourceGuard(prodVerifyIdentity);

        for (String badUrl : List.of(
                "jdbc:mysql://db.example:3306/app?sslMode=DISABLED",
                "jdbc:mysql://db.example:3306/app?sslMode=PREFERRED",
                "jdbc:mysql://db.example:3306/app?sslMode=REQUIRED&sslMode=",
                "jdbc:mysql://db.example:3306/app?sslMode=REQUIRED&sslMode",
                "jdbc:mysql://db.example:3306/app?sslMode=REQUIRED& sslMode =DISABLED",
                "jdbc:mysql://(host=db.example,port=3306,sslMode=DISABLED)/app?sslMode=REQUIRED",
                "jdbc:mysql://ADDRESS=(HOST=db.example)(sslMode=DISABLED)/app?sslMode=REQUIRED",
                "jdbc:mysql://db.example:3306/app?sslmode=REQUIRED",
                "jdbc:mysql://db.example:3306/app?sslMode=DISABLED&sslmode=REQUIRED",
                "jdbc:mysql://db.example:3306/app?sslMode=DISABLED#&sslMode=REQUIRED",
                "jdbc:mysql://db.example:3306/app")) {
            assertGuardRejected(prodEnv(badUrl), "DB_SSL_MODE");
        }
    }

    /** HikariCP's driver properties override the URL's parameters, so a weaker sslMode there is refused as well. */
    @Test
    void checksDriverPropertiesThatOverrideTheUrl() {
        for (String weakMode : List.of("DISABLED", "PREFERRED", " ")) {
            assertGuardRejected(
                    prodEnv(ENCRYPTED_PROD_URL).withProperty("spring.datasource.hikari.data-source-properties.sslMode", weakMode),
                    "data-source-properties.sslMode");
        }

        MockEnvironment tightened = prodEnv(ENCRYPTED_PROD_URL);
        tightened.setProperty("spring.datasource.hikari.data-source-properties.sslMode", "VERIFY_IDENTITY");
        tightened.setProperty("spring.datasource.hikari.data-source-properties.cachePrepStmts", "true");
        new DatasourceGuard(tightened);

        // Outside production the driver properties are not checked.
        MockEnvironment local = environment();
        local.setProperty("spring.datasource.url", "jdbc:mysql://localhost:3307/db?sslMode=DISABLED");
        local.setProperty("spring.datasource.hikari.data-source-properties.sslMode", "DISABLED");
        new DatasourceGuard(local);
    }

    @Test
    void checksHikariJdbcUrlAndDataSourceClassNameOverrides() {
        assertGuardRejected(
                prodEnv(ENCRYPTED_PROD_URL)
                        .withProperty("spring.datasource.hikari.jdbc-url", "jdbc:mysql://db.example:3306/app?sslMode=DISABLED"),
                "spring.datasource.hikari.jdbc-url");

        new DatasourceGuard(prodEnv(ENCRYPTED_PROD_URL)
                .withProperty("spring.datasource.hikari.jdbc-url", "jdbc:mysql://db.example:3306/app?sslMode=VERIFY_CA"));

        assertGuardRejected(
                prodEnv(ENCRYPTED_PROD_URL)
                        .withProperty("spring.datasource.hikari.data-source-class-name", "com.mysql.cj.jdbc.MysqlDataSource"),
                "data-source-class-name");

        MockEnvironment dsClassWithSsl = prodEnv(ENCRYPTED_PROD_URL);
        dsClassWithSsl.setProperty("spring.datasource.hikari.data-source-class-name", "com.mysql.cj.jdbc.MysqlDataSource");
        dsClassWithSsl.setProperty("spring.datasource.hikari.data-source-properties.sslMode", "VERIFY_IDENTITY");
        new DatasourceGuard(dsClassWithSsl);
    }

    /** Connector/J also reads yes, 1 and a bare key as on, so a setting that is given must be false. */
    @Test
    void refusesPublicKeyRetrievalInProdWhereverItIsSwitchedOn() {
        for (String parameter : List.of(
                "allowPublicKeyRetrieval=true", " allowPublicKeyRetrieval =true", "allowPublicKeyRetrieval")) {
            assertGuardRejected(prodEnv(ENCRYPTED_PROD_URL + "&" + parameter), "allowPublicKeyRetrieval");
        }
        assertGuardRejected(
                prodEnv(ENCRYPTED_PROD_URL)
                        .withProperty("spring.datasource.hikari.jdbc-url", ENCRYPTED_PROD_URL + "&allowPublicKeyRetrieval=true"),
                "allowPublicKeyRetrieval");
        assertGuardRejected(
                prodEnv(ENCRYPTED_PROD_URL)
                        .withProperty("spring.datasource.hikari.data-source-properties.allowPublicKeyRetrieval", "1"),
                "allowPublicKeyRetrieval");

        MockEnvironment pkrExplicitFalse = prodEnv(ENCRYPTED_PROD_URL + "&allowPublicKeyRetrieval=false");
        pkrExplicitFalse.setProperty("spring.datasource.hikari.data-source-properties.allowPublicKeyRetrieval", "false");
        new DatasourceGuard(pkrExplicitFalse);
    }

    @ParameterizedTest
    @CsvSource({
            "spring.datasource.password, replace-with-db-pass, DB_PASSWORD",
            "spring.datasource.password, REPLACE_DB_PASSWORD, DB_PASSWORD",
            "spring.flyway.enabled, false, spring.flyway.enabled",
            "spring.flyway.baseline-on-migrate, true, spring.flyway.baseline-on-migrate",
            "spring.jpa.hibernate.ddl-auto, update, spring.jpa.hibernate.ddl-auto",
            "spring.jpa.properties.hibernate.hbm2ddl.auto, create, hibernate.hbm2ddl.auto",
            "spring.jpa.properties.jakarta.persistence.schema-generation.database.action, drop-and-create, schema-generation.database.action",
            "spring.flyway.url, jdbc:mysql://db.example:3306/app?sslMode=DISABLED, spring.flyway.url",
            "spring.datasource.url, jdbc:mysql://db.example:3306/app?sslMode=REQUIRED&ssl%4dode=DISABLED, sslMode",
            "spring.datasource.url, jdbc:mysql://db.example:3306/app?sslMode=REQUIRED&allow%50ublicKeyRetrieval=true, allowPublicKeyRetrieval",
            "spring.datasource.hikari.data-source-properties.url, jdbc:mysql://db.example:3306/app?sslMode=DISABLED, data-source-properties.url"
    })
    void rejectsUnsafeProdRuntimeFlagsAndOverrides(
            String property, String value, String expectedFragment) {
        assertGuardRejected(prodEnv(ENCRYPTED_PROD_URL).withProperty(property, value), expectedFragment);
    }

    @Test
    void rejectsLocalOrDemoCombinedWithProd() {
        MockEnvironment localProd = prodEnv(ENCRYPTED_PROD_URL);
        localProd.setActiveProfiles("local", "prod");
        assertGuardRejected(localProd, "local");

        MockEnvironment demoProd = prodEnv(ENCRYPTED_PROD_URL);
        demoProd.setActiveProfiles("demo", "production");
        assertGuardRejected(demoProd, "demo");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            demo      | true  | ai_chinese_learning      | Refusing to empty protected database
            demo      | false | ai_chinese_learning_demo | spring.flyway.enabled
            demo      | true  | ''                       | database name must be nonblank
            demo,prod | true  | ai_chinese_learning_demo | Production cannot run with
            """)
    void failsBeforeEntityManagerFactoryAndFlyway(
            String profiles, String flywayEnabled, String resetDatabase, String expectedMessageFragment) {
        DataSource dataSource = mock(DataSource.class);
        new ApplicationContextRunner()
                .withUserConfiguration(DatasourceGuard.class, SchemaResetConfig.class)
                .withBean(DataSource.class, () -> dataSource)
                .withBean("entityManagerFactory", EntityManagerFactory.class, () -> {
                    throw new AssertionError("EntityManagerFactory initialized before the database guard");
                })
                .withBean("flywayInitializer", FlywayMigrationInitializer.class, () -> {
                    throw new AssertionError("FlywayMigrationInitializer initialized before the database guard");
                })
                .withPropertyValues(
                        "spring.profiles.active=" + profiles,
                        "spring.flyway.enabled=" + flywayEnabled,
                        "DEMO_DB_NAME=" + resetDatabase)
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure())
                            .hasRootCauseInstanceOf(IllegalStateException.class)
                            .rootCause()
                            .hasMessageContaining(expectedMessageFragment);
                    verifyNoInteractions(dataSource);
                });
    }
}
