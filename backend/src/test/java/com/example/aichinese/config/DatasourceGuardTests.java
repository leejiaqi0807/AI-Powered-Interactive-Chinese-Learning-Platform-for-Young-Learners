package com.example.aichinese.config;

import static com.example.aichinese.support.ConfigFixtures.environment;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;

import javax.sql.DataSource;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationInfo;
import org.flywaydb.core.api.MigrationInfoService;
import org.flywaydb.core.api.configuration.Configuration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.mock.env.MockEnvironment;

import com.example.aichinese.support.MySqlSchema;

import jakarta.persistence.EntityManagerFactory;

class DatasourceGuardTests {

    private static final String ENCRYPTED_PROD_URL = "jdbc:mysql://db.example:3306/app?sslMode=VERIFY_IDENTITY"
            + "&trustCertificateKeyStoreUrl=file:/run/ms-db-ca/public-ca.jks"
            + "&trustCertificateKeyStoreType=JKS&fallbackToSystemTrustStore=false";

    private static DataSource database(String product, int major, int minor) throws SQLException {
        return database(product, major, minor, true);
    }

    private static DataSource database(String product, int major, int minor, boolean safeChecks) throws SQLException {
        DataSource source = mock(DataSource.class);
        Connection connection = mock(Connection.class);
        DatabaseMetaData metadata = mock(DatabaseMetaData.class);
        when(source.getConnection()).thenReturn(connection);
        when(connection.getMetaData()).thenReturn(metadata);
        when(metadata.getDatabaseProductName()).thenReturn(product);
        when(metadata.getDatabaseMajorVersion()).thenReturn(major);
        when(metadata.getDatabaseMinorVersion()).thenReturn(minor);
        Statement statement = mock(Statement.class);
        ResultSet checks = mock(ResultSet.class);
        when(connection.createStatement()).thenReturn(statement);
        when(statement.executeQuery(anyString())).thenReturn(checks);
        when(checks.next()).thenReturn(true);
        when(checks.getBoolean(1)).thenReturn(safeChecks);
        return source;
    }

    @Test
    void refusesUnsafeForeignKeyOrUniqueCheckingBeforeAnyDdl() throws SQLException {
        var source = database("MySQL", 26, 10, false);
        var connection = source.getConnection();
        var flyway = mock(Flyway.class);
        var guard = new DatasourceGuard(prodEnv(ENCRYPTED_PROD_URL));
        assertThatThrownBy(() -> guard.persistentMigrations(source).migrate(flyway))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("innodb_native_foreign_keys=ON");
        verifyNoInteractions(flyway);
        var reset = new SchemaResetConfig.SchemaReset(source, "scratch");
        assertThatThrownBy(reset::emptyDatabase).isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("foreign_key_checks").hasMessageContaining("unique_checks");
        verify(connection, never()).getCatalog();
    }

    @ParameterizedTest
    @CsvSource({ "MySQL,8,4", "MySQL,26,7", "MariaDB,26,10" })
    void refusesUnsupportedServersBeforeMigrationOrReset(String product, int major, int minor) throws SQLException {
        var unsupported = database(product, major, minor);
        var supported = database("MySQL", 26, 10);
        var flyway = mock(Flyway.class);
        var config = mock(Configuration.class);
        when(flyway.getConfiguration()).thenReturn(config);
        when(config.getDataSource()).thenReturn(unsupported);
        var guard = new DatasourceGuard(prodEnv(ENCRYPTED_PROD_URL));
        for (var source : List.of(unsupported, supported)) {
            assertThatThrownBy(() -> guard.persistentMigrations(source).migrate(flyway))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("MySQL 26.10");
        }
        when(config.getSchemas()).thenReturn(new String[0]);
        var reset = new SchemaResetConfig.SchemaReset(unsupported, "scratch");
        assertThatThrownBy(() -> reset.migrate(flyway)).hasRootCauseMessage(
                "MandarinSpark requires MySQL 26.10.x. Check the database server before startup.");
        verify(flyway, never()).migrate();
        verify(unsupported.getConnection(), never()).getCatalog();
    }

    @Test
    void currentApplicationAndMigrationServersAllowOneMigration() throws SQLException {
        var flyway = mock(Flyway.class);
        var config = mock(Configuration.class);
        when(flyway.getConfiguration()).thenReturn(config);
        var migrations = database("MySQL", 26, 10);
        when(config.getDataSource()).thenReturn(migrations);
        when(config.getTable()).thenReturn("history");
        var info = mock(MigrationInfoService.class);
        when(flyway.info()).thenReturn(info);
        when(info.current()).thenReturn(mock(MigrationInfo.class));
        when(info.pending()).thenReturn(new MigrationInfo[] { mock(MigrationInfo.class) });
        var application = database("MySQL", 26, 10);
        new DatasourceGuard(environment("local")).persistentMigrations(application).migrate(flyway);
        verify(flyway).migrate();
        // The account that migrates needs the permission. The application's own may be limited to data.
        verify(migrations.getConnection().createStatement()).execute("ALTER TABLE `history`");
        verify(application.getConnection().createStatement(), never()).execute(anyString());
    }

    /** A failed migration in the history would block every later start, also with an account that has the permission. */
    @Test
    void anAccountThatCannotChangeTheStructureLeavesTheHistoryAlone() {
        var guard = new DatasourceGuard(environment("local"));
        try (MySqlSchema schema = MySqlSchema.recreate("_guard_check")) {
            var source = schema.dataSource();
            var flyway = Flyway.configure().dataSource(source).load();
            Flyway.configure().dataSource(source).target("1").load().migrate();

            // The server refuses structure changes in a read-only session, as it does without the permission.
            schema.jdbc().execute("set session transaction_read_only = on");
            assertThatThrownBy(() -> guard.persistentMigrations(source).migrate(flyway))
                    .isInstanceOf(IllegalStateException.class).hasMessageContaining("migration account");
            schema.jdbc().execute("set session transaction_read_only = off");
            assertThat(schema.jdbc().queryForList("select version from flyway_schema_history", String.class))
                    .containsExactly("1");

            guard.persistentMigrations(source).migrate(flyway);
            assertThat(flyway.info().pending()).isEmpty();

            // Once up to date, every start works without the permission.
            schema.jdbc().execute("set session transaction_read_only = on");
            guard.persistentMigrations(source).migrate(flyway);
        }
    }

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
    void runtimeDeclinesMigrationCredentialsAndSchemaOverrides() {
        for (String key : List.of("spring.flyway.user", "spring.flyway.password", "spring.flyway.locations",
                "spring.flyway.schemas", "spring.flyway.target", "spring.datasource.hikari.connection-init-sql",
                "spring.datasource.hikari.username", "spring.datasource.hikari.password")) {
            assertGuardRejected(prodEnv(ENCRYPTED_PROD_URL).withProperty(key, "unreviewed"), key);
        }
        assertGuardRejected(prodEnv(ENCRYPTED_PROD_URL).withProperty("spring.flyway.out-of-order", "true"), "Unsafe");
        assertGuardRejected(prodEnv(ENCRYPTED_PROD_URL).withProperty("spring.flyway.clean-disabled", "false"), "Unsafe");
    }

    @Test
    void onlyUsesLocalDedicatedTrust() {
        for (String url : List.of(
                "jdbc:mysql://db.example:3306/app?sslMode=VERIFY_IDENTITY",
                ENCRYPTED_PROD_URL.replace("file:/", "https://"),
                ENCRYPTED_PROD_URL.replace("file:/", "file://"),
                ENCRYPTED_PROD_URL.replace("JKS", "PKCS12"),
                ENCRYPTED_PROD_URL.replace("=false", "=true"),
                ENCRYPTED_PROD_URL + "&connectionTimeZone=UTC",
                ENCRYPTED_PROD_URL + "&forceConnectionTimeZoneToSession=false")) {
            assertGuardRejected(prodEnv(url), "sslMode");
        }
    }

    @Test
    void rejectsAmbientSecretsBeforePoolStarts() {
        for (String key : java.util.List.of("DB_PASSWORD", "SPRING_DATASOURCE_PASSWORD", "MYSQL_PWD",
                "MYSQL_ROOT_PASSWORD", "MYSQL_PASSWORD", "SPRING_FLYWAY_PASSWORD")) {
            var env = prodEnv(ENCRYPTED_PROD_URL);
            var guard = new DatasourceGuard(env);
            env.setProperty(key, "fixture");
            assertThatThrownBy(guard::requireRuntimeFiles).hasMessageContaining("environment variables");
        }
        assertThatThrownBy(new DatasourceGuard(prodEnv(ENCRYPTED_PROD_URL))::requireRuntimeFiles)
                .hasMessageContaining("credential mount");
    }

    @Test
    void neverMigratesOnASeparateProductionConnection() throws SQLException {
        Flyway flyway = mock(Flyway.class);
        var config = mock(Configuration.class);
        when(flyway.getConfiguration()).thenReturn(config);
        var separate = database("MySQL",26,10);
        when(config.getDataSource()).thenReturn(separate);
        var guard = new DatasourceGuard(prodEnv(ENCRYPTED_PROD_URL));
        assertThatThrownBy(() -> guard.persistentMigrations(database("MySQL",26,10)).migrate(flyway))
                .hasMessageContaining("must not receive a migration account");
        verify(flyway, never()).migrate();
    }

    @Test
    void requiresEncryptedSslModeInProd() {
        MockEnvironment local = environment()
                .withProperty("spring.datasource.url", "jdbc:mysql://localhost:3307/db?sslMode=DISABLED");
        new DatasourceGuard(local);

        new DatasourceGuard(prodEnv(ENCRYPTED_PROD_URL));

        MockEnvironment prodVerifyIdentity = prodEnv(ENCRYPTED_PROD_URL);
        prodVerifyIdentity.setActiveProfiles("production");
        new DatasourceGuard(prodVerifyIdentity);

        for (String badUrl : List.of(
                "jdbc:mysql://db.example:3306/app?sslMode=REQUIRED",
                "jdbc:mysql://db.example:3306/app?sslMode=VERIFY_CA",
                ENCRYPTED_PROD_URL + "&sslMode=VERIFY_IDENTITY",
                ENCRYPTED_PROD_URL + "&socketFactory=unexpected",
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

        assertGuardRejected(prodEnv(ENCRYPTED_PROD_URL)
                .withProperty("spring.datasource.hikari.jdbc-url", "jdbc:mysql://db.example:3306/app?sslMode=VERIFY_CA"),
                "spring.datasource.hikari.jdbc-url");

        assertGuardRejected(
                prodEnv(ENCRYPTED_PROD_URL)
                        .withProperty("spring.datasource.hikari.data-source-class-name", "com.mysql.cj.jdbc.MysqlDataSource"),
                "data-source-class-name");

        MockEnvironment dsClassWithSsl = prodEnv(ENCRYPTED_PROD_URL);
        dsClassWithSsl.setProperty("spring.datasource.hikari.data-source-class-name", "com.mysql.cj.jdbc.MysqlDataSource");
        dsClassWithSsl.setProperty("spring.datasource.hikari.data-source-properties.sslMode", "VERIFY_IDENTITY");
        assertGuardRejected(dsClassWithSsl, "data-source-class-name");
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
            "spring.flyway.validate-on-migrate, false, spring.flyway.validate-on-migrate",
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
