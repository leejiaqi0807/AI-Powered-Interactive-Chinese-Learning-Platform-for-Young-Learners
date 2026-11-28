package com.example.aichinese.config.seed;

import java.sql.Connection;
import java.sql.SQLException;

import javax.sql.DataSource;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.boot.autoconfigure.AbstractDependsOnBeanFactoryPostProcessor;
import org.springframework.boot.autoconfigure.flyway.FlywayMigrationInitializer;
import org.springframework.boot.autoconfigure.orm.jpa.EntityManagerFactoryDependsOnPostProcessor;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;

import com.example.aichinese.config.ProductionProfiles;
import com.example.aichinese.config.SchemaResetConfig;

/**
 * Refuses to run demo seeders against a production profile, a Flyway-managed database, the default persistent
 * database ({@code ai_chinese_learning}), or any database other than {@code app.schema-reset.database}.
 */
@Configuration(proxyBeanMethods = false)
@Profile("demo")
public class DemoProfileGuard implements InitializingBean {

    private final DataSource dataSource;
    private final Environment environment;

    public DemoProfileGuard(DataSource dataSource, Environment environment) {
        this.dataSource = dataSource;
        this.environment = environment;
    }

    @Override
    public void afterPropertiesSet() throws SQLException {
        if (ProductionProfiles.isActive(environment)) {
            throw new IllegalStateException("The demo profile must not be active when the prod profile is active.");
        }
        Binder binder = Binder.get(environment);
        if (binder.bind("spring.flyway.enabled", Boolean.class).orElse(true)) {
            throw new IllegalStateException(
                    "Refusing to run demo seeders with spring.flyway.enabled=true on a managed database.");
        }
        String resetDatabase = binder.bind("app.schema-reset.database", String.class).orElse("").strip();
        if (resetDatabase.isEmpty() || SchemaResetConfig.DEFAULT_PERSISTENT_DB.equalsIgnoreCase(resetDatabase)) {
            throw new IllegalStateException("Refusing to run demo seeders against '" + resetDatabase
                    + "': app.schema-reset.database must name an isolated demo/test database.");
        }
        try (Connection connection = dataSource.getConnection()) {
            String connected = connection.getCatalog();
            if (!resetDatabase.equals(connected)) {
                throw new IllegalStateException("Refusing to seed demo data into database '" + connected
                        + "': expected isolated database '" + resetDatabase + "'.");
            }
        }
    }

    /** Ensures demo profile checks reject unsafe targets before SchemaReset can drop any tables. */
    @Bean
    static BeanFactoryPostProcessor schemaResetDependsOnDemoProfileGuard() {
        return new AbstractDependsOnBeanFactoryPostProcessor(
                SchemaResetConfig.SchemaReset.class, DemoProfileGuard.class) {
        };
    }

    /** Ensures demo profile checks reject unsafe targets before Hibernate DDL runs even if SchemaReset is inactive. */
    @Bean
    static EntityManagerFactoryDependsOnPostProcessor entityManagerFactoryDependsOnDemoProfileGuard() {
        return new EntityManagerFactoryDependsOnPostProcessor(DemoProfileGuard.class);
    }

    /** Ensures demo profile checks reject unsafe targets before Flyway can migrate a managed database. */
    @Bean
    static BeanFactoryPostProcessor flywayDependsOnDemoProfileGuard() {
        return new AbstractDependsOnBeanFactoryPostProcessor(
                FlywayMigrationInitializer.class, DemoProfileGuard.class) {
        };
    }
}
