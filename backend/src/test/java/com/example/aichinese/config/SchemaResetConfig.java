package com.example.aichinese.config;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

import javax.sql.DataSource;

import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.autoconfigure.AbstractDependsOnBeanFactoryPostProcessor;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationInitializer;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationStrategy;
import org.springframework.boot.jpa.autoconfigure.EntityManagerFactoryDependsOnPostProcessor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

import lombok.extern.slf4j.Slf4j;

/** Only demo and test rebuild their database. Flyway creates the same schema in all profiles. */
@Configuration(proxyBeanMethods = false)
@Profile({ "demo", "test" })
public class SchemaResetConfig {

    private static final String PERSISTENT_DB = "ai_chinese_learning";

    // Fail before either initializer can modify a database, including when Flyway has been disabled.
    @Bean
    static EntityManagerFactoryDependsOnPostProcessor guardHibernate() {
        return new EntityManagerFactoryDependsOnPostProcessor(SchemaReset.class);
    }

    @Bean
    static BeanFactoryPostProcessor guardFlyway() {
        return new AbstractDependsOnBeanFactoryPostProcessor(FlywayMigrationInitializer.class, SchemaReset.class) {};
    }

    @Bean
    @org.springframework.context.annotation.Primary
    SchemaReset schemaReset(DataSource dataSource, Environment environment) {
        // Demo seeder tests activate both profiles and must only reset the test database.
        String testDatabase = environment.getProperty("TEST_DB_NAME", "ai_chinese_learning_test");
        String demoDatabase = environment.getProperty("DEMO_DB_NAME", "ai_chinese_learning_demo");
        String database = environment.matchesProfiles("test") ? testDatabase : demoDatabase;
        if (database.isBlank() || !database.equals(database.strip())) {
            throw new IllegalStateException("The demo/test database name must be nonblank without surrounding spaces.");
        }
        if (testDatabase.strip().equalsIgnoreCase(demoDatabase.strip())) {
            throw new IllegalStateException("TEST_DB_NAME and DEMO_DB_NAME must name separate databases.");
        }
        if (PERSISTENT_DB.equalsIgnoreCase(database)
                || environment.getProperty("DB_NAME", PERSISTENT_DB).strip().equalsIgnoreCase(database)
                || List.of("mysql", "sys", "information_schema", "performance_schema").stream()
                        .anyMatch(database::equalsIgnoreCase)) {
            throw new IllegalStateException("Refusing to empty protected database '" + database + "'.");
        }
        return new SchemaReset(dataSource, database);
    }

    @Slf4j
    record SchemaReset(DataSource dataSource, String database) implements FlywayMigrationStrategy {
        @Override
        public void migrate(Flyway flyway) {
            var config = flyway.getConfiguration();
            if (config.getDataSource() != dataSource || config.getDefaultSchema() != null || config.getSchemas().length != 0) {
                throw new IllegalStateException("Flyway must use the isolated demo/test datasource without schema overrides.");
            }
            if ("true".equals(System.getenv("MS_QA_RESTRICTED"))) {
                // The isolated browser stack already migrated once with its temporary release identity.
                // This connection has no DDL rights and cannot reset the schema.
                if (!database.matches("ai_chinese_learning_e2e(_[a-z]+)?")) {
                    throw new IllegalStateException("Expected the isolated browser schema");
                }
                DatabaseRelease.validateRuntime(flyway, System.getenv("DB_USERNAME"));
                return;
            }
            try {
                emptyDatabase();
            } catch (Exception ex) {
                throw new IllegalStateException("Could not reset the demo/test database.", ex);
            }
            flyway.migrate();
        }

        void emptyDatabase() throws Exception {
            // Keep all integrity checks enabled. A dependency cycle must fail, never be forced.
            try (Connection connection = dataSource.getConnection(); Statement statement = connection.createStatement()) {
                DatasourceGuard.requireCurrentMySql(connection, statement);
                verifyDatabase(connection, statement);
                try (var dir = statement.executeQuery("SELECT @@datadir")) {
                    dir.next();
                    com.example.aichinese.support.MySqlSchema.verifyLab(dir.getString(1));
                }
                List<String> tables = new ArrayList<>();
                try (ResultSet rows = connection.getMetaData().getTables(database, null, "%", new String[] { "TABLE" })) {
                    while (rows.next()) {
                        tables.add(rows.getString("TABLE_NAME"));
                    }
                }
                var children = new java.util.HashMap<String, java.util.Set<String>>();
                try (var keys = statement.executeQuery("""
                        SELECT REFERENCED_TABLE_NAME,TABLE_NAME FROM information_schema.key_column_usage
                        WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_SCHEMA=DATABASE()
                         AND REFERENCED_TABLE_NAME<>TABLE_NAME
                        """)) {
                    while (keys.next()) {
                        children.computeIfAbsent(keys.getString(1), ignored -> new java.util.HashSet<>()).add(keys.getString(2));
                    }
                }
                var remaining = new java.util.LinkedHashSet<>(tables);
                while (!remaining.isEmpty()) {
                    var leaf = remaining.stream().filter(t -> java.util.Collections.disjoint(
                            remaining, children.getOrDefault(t, java.util.Set.of()))).findFirst()
                            .orElseThrow(() -> new IllegalStateException("Cyclic disposable schema"));
                    statement.execute("DROP TABLE " + quote(database) + "." + quote(leaf));
                    remaining.remove(leaf);
                }
                log.info("Emptied database {} ({} tables) before Flyway creates the schema.", database, tables.size());
            }
        }

        private void verifyDatabase(Connection connection, Statement statement) throws SQLException {
            // Connector/J can retain the original catalog after a session initializer runs USE.
            requireTarget(connection.getCatalog(), false);
            try (ResultSet row = statement.executeQuery("SELECT DATABASE(), @@lower_case_table_names")) {
                row.next();
                requireTarget(row.getString(1), row.getInt(2) != 0);
            }
        }

        private void requireTarget(String connected, boolean ignoreCase) {
            boolean matches = ignoreCase ? database.equalsIgnoreCase(connected) : database.equals(connected);
            if (!matches) {
                throw new IllegalStateException("Refusing to empty database " + connected
                        + ": the schema reset is for " + database + " only.");
            }
        }

        private static String quote(String name) {
            return "`" + name.replace("`", "``") + "`";
        }
    }
}
