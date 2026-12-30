package com.example.aichinese.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;

import javax.sql.DataSource;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import com.example.aichinese.support.MySqlSchema;

/**
 * The reset that empties the demo (and test) database before Flyway rebuilds it: every table goes, foreign keys and
 * tables no entity knows included, but only in the database it is meant for. Runs against the MySQL server of the tests,
 * in a database of its own (created and dropped here, named after TEST_DB_NAME so that concurrent runs do not meet).
 */
class SchemaResetTests {

    private MySqlSchema database;

    @BeforeEach
    void createTablesWithForeignKey() {
        database = MySqlSchema.recreate("_reset_check");
        JdbcTemplate jdbc = database.jdbc();
        // A dependent table must not prevent the database from being reset.
        jdbc.execute("CREATE TABLE users (id bigint PRIMARY KEY)");
        jdbc.execute("""
                CREATE TABLE dependent_rows (id bigint PRIMARY KEY, created_by_user_id bigint,
                  CONSTRAINT fk_dependent_user FOREIGN KEY (created_by_user_id) REFERENCES users (id))
                """);
    }

    @AfterEach
    void dropDatabase() {
        if (database != null) {
            database.close();
        }
    }

    @Test
    void emptiesTheDatabaseItIsFor() throws Exception {
        database.jdbc().execute("CREATE TABLE `legacy``data` (id bigint PRIMARY KEY)");
        new SchemaResetConfig.SchemaReset(database.dataSource(), database.name()).emptyDatabase();

        assertThat(tables()).isEmpty();
        // Foreign key checks are back on for the connection that did the reset.
        assertThat(database.jdbc().queryForObject("select @@foreign_key_checks", Integer.class)).isEqualTo(1);
    }

    @Test
    void failedDropRestoresForeignKeyChecksOnTheSameConnection() throws Exception {
        DataSource source = mock(DataSource.class);
        try (Connection connection = spy(database.dataSource().getConnection());
                Statement statement = spy(connection.createStatement())) {
            doReturn(connection).when(source).getConnection();
            doReturn(statement).when(connection).createStatement();
            doThrow(new SQLException("drop denied")).when(statement)
                    .execute("DROP TABLE `" + database.name() + "`.`users`");

            assertThatThrownBy(() -> new SchemaResetConfig.SchemaReset(source, database.name()).emptyDatabase())
                    .isInstanceOf(SQLException.class)
                    .hasMessage("drop denied");
            assertThat(database.jdbc().queryForObject("select @@foreign_key_checks", Integer.class)).isEqualTo(1);
        }
    }

    @Test
    void refusesToDropTablesAfterTheSessionSwitchesDatabase() {
        try (MySqlSchema other = MySqlSchema.recreate("_schema_check")) {
            other.jdbc().execute("CREATE TABLE users (id bigint PRIMARY KEY)");
            database.jdbc().execute("USE `" + other.name() + "`");

            assertThatThrownBy(() -> new SchemaResetConfig.SchemaReset(database.dataSource(), database.name()).emptyDatabase())
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining(other.name());
            assertThat(tables()).containsExactly("users");
        }
    }

    @Test
    void refusesAnyOtherDatabase() {
        assertThatThrownBy(() -> new SchemaResetConfig.SchemaReset(database.dataSource(), "other_database").emptyDatabase())
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("Refusing to empty database " + database.name() + ": the schema reset is for other_database only.");

        assertThat(tables()).containsExactlyInAnyOrder("dependent_rows", "users");
    }

    private List<String> tables() {
        return database.jdbc().queryForList(
                "select table_name from information_schema.tables where table_schema = database()", String.class);
    }
}
