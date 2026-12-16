package com.example.aichinese.config;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

import javax.sql.DataSource;

import org.flywaydb.core.Flyway;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.autoconfigure.AbstractDependsOnBeanFactoryPostProcessor;
import org.springframework.boot.autoconfigure.flyway.FlywayMigrationInitializer;
import org.springframework.boot.autoconfigure.flyway.FlywayMigrationStrategy;
import org.springframework.boot.autoconfigure.orm.jpa.EntityManagerFactoryDependsOnPostProcessor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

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

    record SchemaReset(DataSource dataSource, String database) implements FlywayMigrationStrategy {
        private static final Logger log = LoggerFactory.getLogger(SchemaReset.class);

        @Override
        public void migrate(Flyway flyway) {
            var config = flyway.getConfiguration();
            if (config.getDataSource() != dataSource || config.getDefaultSchema() != null || config.getSchemas().length != 0) {
                throw new IllegalStateException("Flyway must use the isolated demo/test datasource without schema overrides.");
            }
            try {
                emptyDatabase();
            } catch (Exception ex) {
                throw new IllegalStateException("Could not reset the demo/test database.", ex);
            }
            flyway.migrate();
        }

        void emptyDatabase() throws Exception {
            // One connection: FOREIGN_KEY_CHECKS is a session setting.
            try (Connection connection = dataSource.getConnection(); Statement statement = connection.createStatement()) {
                verifyDatabase(connection, statement);
                List<String> tables = new ArrayList<>();
                try (ResultSet rows = connection.getMetaData().getTables(database, null, "%", new String[] { "TABLE" })) {
                    while (rows.next()) {
                        tables.add(rows.getString("TABLE_NAME"));
                    }
                }
                statement.execute("SET FOREIGN_KEY_CHECKS = 0");
                // try-with-resources keeps a failed DROP as the primary exception if restoration also fails.
                try (AutoCloseable restoreChecks = () -> statement.execute("SET FOREIGN_KEY_CHECKS = 1")) {
                    for (String table : tables) {
                        statement.execute("DROP TABLE " + quote(database) + "." + quote(table));
                    }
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
