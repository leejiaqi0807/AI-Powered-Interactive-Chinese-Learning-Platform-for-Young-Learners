package com.example.aichinese.support;

import java.util.regex.Pattern;

import javax.sql.DataSource;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;

/** A dedicated MySQL schema for a test that needs to prepare its own migration or reset state. */
public final class MySqlSchema implements AutoCloseable {

    private static final Pattern SAFE_SCHEMA_NAME = Pattern.compile("[A-Za-z0-9_]{1,64}");

    private final String name;
    private final SingleConnectionDataSource dataSource;
    private final JdbcTemplate jdbc;

    private MySqlSchema(String name) {
        this.name = name;
        dataSource = connect(name);
        jdbc = new JdbcTemplate(dataSource);
    }

    public static MySqlSchema recreate(String suffix) {
        if (suffix == null || suffix.isBlank()) {
            throw new IllegalArgumentException("Schema suffix must not be blank.");
        }
        String name = config("TEST_DB_NAME", "ai_chinese_learning_test") + suffix;
        if (name.equalsIgnoreCase(config("DB_NAME", "ai_chinese_learning").strip())
                || name.equalsIgnoreCase(config("DEMO_DB_NAME", "ai_chinese_learning_demo").strip())) {
            throw new IllegalArgumentException("Scratch schema must be separate from application databases.");
        }
        if (!SAFE_SCHEMA_NAME.matcher(name).matches()) {
            throw new IllegalArgumentException("Unsafe MySQL schema name: " + name);
        }
        onServer("DROP DATABASE IF EXISTS `" + name + "`",
                "CREATE DATABASE `" + name + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci");
        return new MySqlSchema(name);
    }

    public String name() {
        return name;
    }

    public DataSource dataSource() {
        return dataSource;
    }

    public JdbcTemplate jdbc() {
        return jdbc;
    }

    @Override
    public void close() {
        try {
            dataSource.destroy();
        } finally {
            onServer("DROP DATABASE IF EXISTS `" + name + "`");
        }
    }

    private static void onServer(String... statements) {
        SingleConnectionDataSource root = connect("");
        try {
            JdbcTemplate jdbc = new JdbcTemplate(root);
            verifyLab(jdbc.queryForObject("SELECT @@datadir", String.class));
            for (String statement : statements) {
                jdbc.execute(statement);
            }
        } finally {
            root.destroy();
        }
    }

    public static void verifyLab(String actual) {
        String expected = System.getenv("MS_QA_DIR");
        if (expected == null || !java.nio.file.Path.of(expected).equals(java.nio.file.Path.of(actual))) {
            throw new IllegalStateException("Refusing to reset a database outside qa/lab.py");
        }
    }

    private static SingleConnectionDataSource connect(String schema) {
        String port = System.getenv("MS_QA_PORT");
        if (System.getenv("MS_QA_DIR") == null || port == null || !port.matches("[0-9]{1,5}")
                || !port.equals(config("DB_PORT", "")) || !"127.0.0.1".equals(config("DB_HOST", ""))) {
            throw new IllegalStateException("Start the isolated database using qa/lab.py");
        }
        String url = "jdbc:mysql://127.0.0.1:" + port + "/" + schema
                + "?sslMode=DISABLED&allowPublicKeyRetrieval=true&connectionTimeZone=%2B08:00"
                + "&forceConnectionTimeZoneToSession=true&useUnicode=true&characterEncoding=utf8";
        String username = config("DB_USERNAME", "");
        if (username.isBlank()) {
            throw new IllegalStateException("Set DB_USERNAME to the MySQL account for disposable test databases.");
        }
        var source = new SingleConnectionDataSource(url, username, config("DB_PASSWORD", ""), true);
        source.setAutoCommit(true);
        return source;
    }

    private static String config(String name, String fallback) {
        String property = System.getProperty(name);
        if (property != null && !property.isBlank()) {
            return property;
        }
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
