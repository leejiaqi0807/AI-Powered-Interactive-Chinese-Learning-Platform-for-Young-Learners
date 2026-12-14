package com.example.aichinese.config;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import javax.sql.DataSource;

import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.autoconfigure.AbstractDependsOnBeanFactoryPostProcessor;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/**
 * Ensures production deployments keep MySQL transport encryption, non-placeholder DB credentials, Flyway migration
 * discipline, and Hibernate schema validation enabled before any {@link DataSource} connects.
 *
 * <p>{@code application.yml}'s {@code prod | production} document defaults {@code DB_SSL_MODE} to {@code REQUIRED} so
 * operators can tighten to {@code VERIFY_CA} or {@code VERIFY_IDENTITY}; this guard refuses startup if a weaker or
 * blank mode (such as {@code DISABLED}, {@code PREFERRED}, a miscased key, or a trailing empty {@code sslMode=}) is
 * supplied in production, or if local/demo profiles are combined with production.</p>
 */
@Configuration(proxyBeanMethods = false)
public class DatasourceProductionGuard {

    private static final Profiles NON_PRODUCTION_PROFILES = Profiles.of("local", "demo");
    private static final Set<String> ENCRYPTED_SSL_MODES = Set.of("REQUIRED", "VERIFY_CA", "VERIFY_IDENTITY");
    /** Connection properties HikariCP hands to the driver; Connector/J applies them over the URL's parameters. */
    private static final String DRIVER_PROPERTIES = "spring.datasource.hikari.data-source-properties";
    private static final String HIKARI_JDBC_URL = "spring.datasource.hikari.jdbc-url";
    private static final String HIKARI_DATA_SOURCE_CLASS = "spring.datasource.hikari.data-source-class-name";
    private static final String FLYWAY_URL = "spring.flyway.url";

    public DatasourceProductionGuard(Environment environment) {
        if (!ProductionProfiles.isActive(environment)) {
            return;
        }
        if (environment.acceptsProfiles(NON_PRODUCTION_PROFILES)) {
            throw new IllegalStateException(
                    "The local and demo profiles must not be active when the prod profile is active.");
        }

        Binder binder = Binder.get(environment);
        String datasourceUrl = binder.bind("spring.datasource.url", String.class).orElse("");
        validateEncryptedJdbcUrl(datasourceUrl, "DB_SSL_MODE", "allowPublicKeyRetrieval");

        String dbPassword = binder.bind("spring.datasource.password", String.class).orElse(null);
        if (dbPassword == null || dbPassword.isBlank() || ProductionProfiles.isPlaceholder(dbPassword)) {
            throw new IllegalStateException(
                    "DB_PASSWORD must be configured with a non-placeholder password when the prod profile is active.");
        }

        requireMigrationsAndSchemaValidation(binder);
        validateConnectionOverrides(binder);
    }

    /** Flyway owns the schema and Hibernate only validates it: no baseline, no generated or updated tables. */
    private static void requireMigrationsAndSchemaValidation(Binder binder) {
        if (!binder.bind("spring.flyway.enabled", Boolean.class).orElse(true)) {
            throw new IllegalStateException(
                    "spring.flyway.enabled must be true when the prod profile is active.");
        }
        if (binder.bind("spring.flyway.baseline-on-migrate", Boolean.class).orElse(false)) {
            throw new IllegalStateException(
                    "spring.flyway.baseline-on-migrate must be false when the prod profile is active.");
        }
        String ddlAuto = binder.bind("spring.jpa.hibernate.ddl-auto", String.class).orElse("validate").strip();
        if (!"validate".equalsIgnoreCase(ddlAuto)) {
            throw new IllegalStateException(
                    "spring.jpa.hibernate.ddl-auto must be validate when the prod profile is active.");
        }

        Map<String, String> jpaProperties = binder
                .bind("spring.jpa.properties", Bindable.mapOf(String.class, String.class))
                .orElse(Map.of());
        for (Map.Entry<String, String> entry : jpaProperties.entrySet()) {
            String normalizedKey = normalizePropertyKey(entry.getKey());
            String value = stripToEmpty(entry.getValue());
            if ("hibernate.hbm2ddl.auto".equals(normalizedKey) && !"validate".equalsIgnoreCase(value)) {
                throw new IllegalStateException(
                        "spring.jpa.properties.hibernate.hbm2ddl.auto must be validate when the prod profile is active.");
            }
            if (("jakarta.persistence.schema-generation.database.action".equals(normalizedKey)
                    || "javax.persistence.schema-generation.database.action".equals(normalizedKey))
                    && !value.isEmpty() && !"none".equalsIgnoreCase(value)) {
                throw new IllegalStateException(
                        "spring.jpa.properties." + entry.getKey() + " must be none when the prod profile is active.");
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
                    throw new IllegalStateException(DRIVER_PROPERTIES
                            + ".allowPublicKeyRetrieval must be false when the prod profile is active.");
                }
            } else if ("url".equalsIgnoreCase(entry.getKey())) {
                if (validateOptionalEncryptedJdbcUrl(entry.getValue(), DRIVER_PROPERTIES + ".url")) {
                    hasEncryptedDriverSslMode = true;
                }
            }
        }
        String dataSourceClassName = binder.bind(HIKARI_DATA_SOURCE_CLASS, String.class).orElse("");
        if (!dataSourceClassName.isBlank() && !hasEncryptedDriverSslMode) {
            throw new IllegalStateException(DRIVER_PROPERTIES
                    + ".sslMode must be REQUIRED, VERIFY_CA, or VERIFY_IDENTITY when "
                    + HIKARI_DATA_SOURCE_CLASS + " is configured in prod.");
        }
    }

    private static String normalizePropertyKey(String key) {
        return stripToEmpty(key).toLowerCase(Locale.ROOT);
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
        if (jdbcUrl == null || jdbcUrl.isBlank()) {
            throw invalidSslMode(sslLabel);
        }
        int fragment = jdbcUrl.indexOf('#');
        String withoutFragment = fragment >= 0 ? jdbcUrl.substring(0, fragment) : jdbcUrl;
        int queryIndex = withoutFragment.indexOf('?');
        String beforeQuery = queryIndex >= 0 ? withoutFragment.substring(0, queryIndex) : withoutFragment;
        if (hasAuthorityHostProperties(beforeQuery)) {
            throw invalidSslMode(sslLabel);
        }
        if (queryIndex < 0) {
            throw invalidSslMode(sslLabel);
        }

        String sslMode = null;
        String allowPublicKeyRetrieval = null;
        String query = withoutFragment.substring(queryIndex + 1);
        for (String param : query.split("&")) {
            if (param.isEmpty()) {
                continue;
            }
            int eq = param.indexOf('=');
            if (eq == 0) {
                continue;
            }
            String rawKey = (eq > 0 ? param.substring(0, eq) : param).strip();
            String key = decodeUrlComponent(rawKey);
            if ("sslMode".equals(key)) {
                sslMode = eq > 0 ? decodeUrlComponent(param.substring(eq + 1).strip()) : null;
            } else if ("allowPublicKeyRetrieval".equals(key)) {
                allowPublicKeyRetrieval = eq > 0 ? decodeUrlComponent(param.substring(eq + 1).strip()) : "";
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
    static BeanFactoryPostProcessor datasourceDependsOnProductionGuard() {
        return new AbstractDependsOnBeanFactoryPostProcessor(DataSource.class, DatasourceProductionGuard.class) {
        };
    }
}
