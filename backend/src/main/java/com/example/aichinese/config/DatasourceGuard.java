package com.example.aichinese.config;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import javax.sql.DataSource;

import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.autoconfigure.AbstractDependsOnBeanFactoryPostProcessor;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationStrategy;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/**
 * Enforces a single Flyway schema and read-only Hibernate validation before any {@link DataSource} connects.
 * Production also requires encrypted MySQL transport and non-placeholder credentials.
 *
 * <p>{@code application.yml}'s {@code prod | production} document defaults {@code DB_SSL_MODE} to {@code REQUIRED} so
 * operators can tighten to {@code VERIFY_CA} or {@code VERIFY_IDENTITY}; this guard refuses startup if a weaker or
 * blank mode (such as {@code DISABLED}, {@code PREFERRED}, a miscased key, or a trailing empty {@code sslMode=}) is
 * supplied in production, or if local, demo or test profiles are combined with production.</p>
 */
@Configuration(proxyBeanMethods = false)
public class DatasourceGuard {

    private static final Profiles NON_PRODUCTION_PROFILES = Profiles.of("local", "demo", "test");
    private static final Set<String> ENCRYPTED_SSL_MODES = Set.of("REQUIRED", "VERIFY_CA", "VERIFY_IDENTITY");
    /** Connection properties HikariCP hands to the driver; Connector/J applies them over the URL's parameters. */
    private static final String DRIVER_PROPERTIES = "spring.datasource.hikari.data-source-properties";
    private static final String HIKARI_JDBC_URL = "spring.datasource.hikari.jdbc-url";
    private static final String HIKARI_DATA_SOURCE_CLASS = "spring.datasource.hikari.data-source-class-name";
    private static final String FLYWAY_URL = "spring.flyway.url";

    public DatasourceGuard(Environment environment) {
        Binder binder = Binder.get(environment);
        requireMigrationsAndSchemaValidation(binder);
        if (!ProductionProfiles.isActive(environment)) {
            return;
        }
        if (environment.acceptsProfiles(NON_PRODUCTION_PROFILES)) {
            throw new IllegalStateException(
                    "Production cannot run with local, demo or test profiles.");
        }

        String datasourceUrl = binder.bind("spring.datasource.url", String.class).orElse("");
        validateEncryptedJdbcUrl(datasourceUrl, "DB_SSL_MODE", "allowPublicKeyRetrieval");

        String dbPassword = binder.bind("spring.datasource.password", String.class).orElse(null);
        if (dbPassword == null || dbPassword.isBlank() || ProductionProfiles.isPlaceholder(dbPassword)) {
            throw new IllegalStateException(
                    "DB_PASSWORD must be configured with a non-placeholder password when the prod profile is active.");
        }

        validateConnectionOverrides(binder);
    }

    /** Verify the actual server, including a separately configured migration connection, before applying SQL. */
    @Bean
    @Profile("!demo & !test")
    FlywayMigrationStrategy persistentMigrations(DataSource application) {
        return flyway -> {
            requireCurrentMySql(application);
            DataSource migrations = flyway.getConfiguration().getDataSource();
            if (migrations != application) {
                requireCurrentMySql(migrations);
            }
            requireStructureRights(flyway);
            flyway.migrate();
        };
    }

    /**
     * MySQL cannot roll back a structure change, and Flyway records a refused one as a failed migration that blocks every
     * later start. An account that may only read and write data is therefore turned away before anything is recorded.
     */
    private static void requireStructureRights(Flyway flyway) {
        var migrations = flyway.info();
        if (migrations.current() == null || migrations.pending().length == 0) {
            return;
        }
        var config = flyway.getConfiguration();
        try (Connection connection = config.getDataSource().getConnection();
                Statement statement = connection.createStatement()) {
            // Without any change this only checks the permission.
            statement.execute("ALTER TABLE `" + config.getTable() + "`");
        } catch (SQLException ex) {
            throw new IllegalStateException("This version changes the database structure, which this database account may "
                    + "not do. Back up the database, then start once with the migration account (SPRING_FLYWAY_USER and "
                    + "SPRING_FLYWAY_PASSWORD). Nothing has been changed yet.", ex);
        }
    }

    private static void requireCurrentMySql(DataSource source) {
        try (Connection connection = source.getConnection(); Statement statement = connection.createStatement()) {
            requireCurrentMySql(connection, statement);
        } catch (SQLException ex) {
            throw new IllegalStateException("Could not verify the MySQL server before migration.", ex);
        }
    }

    static void requireCurrentMySql(Connection connection, Statement statement) throws SQLException {
        var metadata = connection.getMetaData();
        if (!"MySQL".equals(metadata.getDatabaseProductName())
                || metadata.getDatabaseMajorVersion() != 26 || metadata.getDatabaseMinorVersion() != 10) {
            throw new IllegalStateException("MandarinSpark requires MySQL 26.10.x. Check the database server before startup.");
        }
        // In 26.10 the default SQL-layer checks can accept a missing parent on some composite child indexes.
        // Check the running server as well as this session before either migration or a disposable schema reset.
        try (var result = statement.executeQuery("""
                select @@global.innodb_native_foreign_keys
                   and @@global.foreign_key_checks and @@session.foreign_key_checks
                   and @@global.unique_checks and @@session.unique_checks
                """)) {
            if (!result.next() || !result.getBoolean(1)) {
                throw new IllegalStateException("Start MySQL with innodb_native_foreign_keys=ON "
                        + "and enable foreign_key_checks and unique_checks.");
            }
        }
    }

    /** Flyway owns the schema and Hibernate only validates it: no baseline, no generated or updated tables. */
    private static void requireMigrationsAndSchemaValidation(Binder binder) {
        if (!binder.bind("spring.flyway.enabled", Boolean.class).orElse(true)) {
            throw new IllegalStateException(
                    "spring.flyway.enabled must be true.");
        }
        // An older V1 can have the same version number but a different schema and checksum.
        if (!binder.bind("spring.flyway.validate-on-migrate", Boolean.class).orElse(true)) {
            throw new IllegalStateException(
                    "spring.flyway.validate-on-migrate must be true.");
        }
        if (binder.bind("spring.flyway.baseline-on-migrate", Boolean.class).orElse(false)) {
            throw new IllegalStateException(
                    "spring.flyway.baseline-on-migrate must be false.");
        }
        String ddlAuto = binder.bind("spring.jpa.hibernate.ddl-auto", String.class).orElse("validate").strip();
        if (!"validate".equalsIgnoreCase(ddlAuto)) {
            throw new IllegalStateException(
                    "spring.jpa.hibernate.ddl-auto must be validate.");
        }

        Map<String, String> jpaProperties = binder
                .bind("spring.jpa.properties", Bindable.mapOf(String.class, String.class))
                .orElse(Map.of());
        for (Map.Entry<String, String> entry : jpaProperties.entrySet()) {
            String normalizedKey = entry.getKey().strip().toLowerCase(Locale.ROOT);
            String value = stripToEmpty(entry.getValue());
            if ("hibernate.hbm2ddl.auto".equals(normalizedKey) && !"validate".equalsIgnoreCase(value)) {
                throw new IllegalStateException(
                        "spring.jpa.properties.hibernate.hbm2ddl.auto must be validate.");
            }
            if (("jakarta.persistence.schema-generation.database.action".equals(normalizedKey)
                    || "javax.persistence.schema-generation.database.action".equals(normalizedKey))
                    && !value.isEmpty() && !"none".equalsIgnoreCase(value)) {
                throw new IllegalStateException(
                        "spring.jpa.properties." + entry.getKey() + " must be none.");
            }
        }
    }

    /**
     * The other places a connection URL or driver setting can come from (Flyway's own URL, Hikari's URL, data source
     * class and driver properties) must not weaken what spring.datasource.url requires.
     */
    private static void validateConnectionOverrides(Binder binder) {
        validateOptionalEncryptedJdbcUrl(binder.bind(FLYWAY_URL, String.class).orElse(""), FLYWAY_URL);
        validateOptionalEncryptedJdbcUrl(binder.bind(HIKARI_JDBC_URL, String.class).orElse(""), HIKARI_JDBC_URL);
        Map<String, String> driverProperties = binder
                .bind(DRIVER_PROPERTIES, Bindable.mapOf(String.class, String.class))
                .orElse(Map.of());
        boolean hasEncryptedDriverSslMode = false;
        for (Map.Entry<String, String> entry : driverProperties.entrySet()) {
            if ("sslMode".equalsIgnoreCase(entry.getKey())) {
                String value = stripToEmpty(entry.getValue());
                if (!isEncryptedSslMode(value)) {
                    throw new IllegalStateException(DRIVER_PROPERTIES
                            + ".sslMode must be REQUIRED, VERIFY_CA, or VERIFY_IDENTITY when the prod profile is active.");
                }
                hasEncryptedDriverSslMode = true;
            } else if ("allowPublicKeyRetrieval".equalsIgnoreCase(entry.getKey())) {
                if (enablesPublicKeyRetrieval(stripToEmpty(entry.getValue()))) {
                    throw invalidPublicKeyRetrieval(DRIVER_PROPERTIES + ".allowPublicKeyRetrieval");
                }
            } else if ("url".equalsIgnoreCase(entry.getKey())) {
                // Always validate the URL, even if another property already supplied an encrypted mode.
                hasEncryptedDriverSslMode |= validateOptionalEncryptedJdbcUrl(entry.getValue(), DRIVER_PROPERTIES + ".url");
            }
        }
        String dataSourceClassName = binder.bind(HIKARI_DATA_SOURCE_CLASS, String.class).orElse("");
        if (!dataSourceClassName.isBlank() && !hasEncryptedDriverSslMode) {
            throw new IllegalStateException(DRIVER_PROPERTIES
                    + ".sslMode must be REQUIRED, VERIFY_CA, or VERIFY_IDENTITY when "
                    + HIKARI_DATA_SOURCE_CLASS + " is configured in prod.");
        }
    }

    /** A bound property key or value without surrounding whitespace; {@code ""} for null. */
    private static String stripToEmpty(String value) {
        return value == null ? "" : value.strip();
    }

    private static boolean validateOptionalEncryptedJdbcUrl(String rawUrl, String propertyLabel) {
        String value = stripToEmpty(rawUrl);
        if (value.isEmpty()) {
            return false;
        }
        validateEncryptedJdbcUrl(value, propertyLabel, propertyLabel + " allowPublicKeyRetrieval");
        return true;
    }

    private static boolean isEncryptedSslMode(String mode) {
        return mode != null && ENCRYPTED_SSL_MODES.contains(mode.toUpperCase(Locale.ROOT));
    }

    /**
     * Enforces MySQL Connector/J query semantics without a compile-time driver dependency:
     * rejects authority-level per-host property syntax ({@code (...)} / {@code ADDRESS=(...)}),
     * trims keys before percent-decoding (matching {@code ConnectionUrlParser}), and treats bare
     * keys without {@code =} as resetting {@code sslMode} to null or enabling {@code allowPublicKeyRetrieval}.
     */
    private static void validateEncryptedJdbcUrl(String jdbcUrl, String sslLabel, String pkrLabel) {
        int fragment = jdbcUrl.indexOf('#');
        String withoutFragment = fragment >= 0 ? jdbcUrl.substring(0, fragment) : jdbcUrl;
        int queryIndex = withoutFragment.indexOf('?');
        if (queryIndex < 0 || hasAuthorityHostProperties(withoutFragment.substring(0, queryIndex))) {
            throw invalidSslMode(sslLabel);
        }

        String sslMode = null;
        String allowPublicKeyRetrieval = null;
        String query = withoutFragment.substring(queryIndex + 1);
        for (String param : query.split("&")) {
            String[] pair = param.split("=", 2);
            String key = decodeUrlComponent(pair[0].strip());
            if ("sslMode".equals(key)) {
                sslMode = pair.length == 2 ? decodeUrlComponent(pair[1].strip()) : null;
            } else if ("allowPublicKeyRetrieval".equals(key)) {
                allowPublicKeyRetrieval = pair.length == 2 ? decodeUrlComponent(pair[1].strip()) : "";
            }
        }

        if (!isEncryptedSslMode(sslMode)) {
            throw invalidSslMode(sslLabel);
        }
        if (enablesPublicKeyRetrieval(allowPublicKeyRetrieval)) {
            throw invalidPublicKeyRetrieval(pkrLabel);
        }
    }

    /** Rejects Connector/J per-host property overrides such as {@code (host=...,sslMode=DISABLED)} or {@code ADDRESS=(...)}. */
    private static boolean hasAuthorityHostProperties(String beforeQuery) {
        int schemeSep = beforeQuery.indexOf("://");
        if (schemeSep < 0) {
            return true;
        }
        String rest = beforeQuery.substring(schemeSep + 3);
        int slash = rest.indexOf('/');
        String authority = slash >= 0 ? rest.substring(0, slash) : rest;
        int at = authority.lastIndexOf('@');
        String hosts = at >= 0 ? authority.substring(at + 1) : authority;
        return hosts.indexOf('(') >= 0 || hosts.indexOf(')') >= 0 || hosts.indexOf('=') >= 0;
    }

    private static String decodeUrlComponent(String raw) {
        if (raw.indexOf('%') < 0 && raw.indexOf('+') < 0) {
            return raw;
        }
        try {
            return URLDecoder.decode(raw, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException ignored) {
            return raw;
        }
    }

    private static IllegalStateException invalidSslMode(String sslLabel) {
        return new IllegalStateException(
                sslLabel + " must set sslMode to REQUIRED, VERIFY_CA, or VERIFY_IDENTITY when the prod profile is active.");
    }

    private static IllegalStateException invalidPublicKeyRetrieval(String pkrLabel) {
        return new IllegalStateException(
                pkrLabel + " must be false when the prod profile is active.");
    }

    /** Connector/J treats {@code true}, {@code yes} and {@code 1} as true; require explicit {@code false} when set. */
    private static boolean enablesPublicKeyRetrieval(String value) {
        return value != null && !"false".equalsIgnoreCase(value.strip());
    }

    /** Forces every {@link DataSource} bean to initialize after this guard so unencrypted connections never open. */
    @Bean
    static BeanFactoryPostProcessor datasourceDependsOnGuard() {
        return new AbstractDependsOnBeanFactoryPostProcessor(DataSource.class, DatasourceGuard.class) {
        };
    }
}
