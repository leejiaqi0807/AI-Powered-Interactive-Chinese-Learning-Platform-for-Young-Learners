package com.example.aichinese.config;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.HexFormat;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

import org.flywaydb.core.Flyway;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** Single-use release process. No Spring application context, HTTP, bootstrap users or background jobs. */
public final class DatabaseRelease {
    private static final String HISTORY = "flyway_schema_history";
    private static final String LOCK = "mandarinspark.schema.release";
    private static final Map<Integer, String> CATALOG = Map.of(
            3, "56eb095a5724dedb89213b0c62beeb729fd51354454ba7ed0796424b461c12a6",
            4, "e4d6431461e236bc8c5c61f58c7cd38188d401caf256d88a6764dc2e463333f1",
            7, "7ab4021af660b23416b58375c978485346e3b670784ecfa3e54d7e3e427f58fa");
    private static final int[] SUMS = {40307222, -712296392, -85375981, 1309144814, -854635218, -1164419241, 1145703612};

    private DatabaseRelease() {}

    private static void require(boolean condition, String stage) {
        if (!condition) throw new IllegalStateException("Database contract refused: " + stage);
    }

    static String localFile(Path directory, String name) throws IOException {
        Path file = directory.resolve(name);
        require(directory.isAbsolute() && Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)
                && Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && Files.size(file) <= 512, "file");
        if (Files.getFileStore(file).supportsFileAttributeView("posix")) {
            for (Path item : new Path[]{directory, file}) {
                for (PosixFilePermission bit : Files.getPosixFilePermissions(item)) {
                    require(bit.name().startsWith("OWNER_"), "private directory and file permissions");
                }
            }
        }
        return Files.readString(file).stripTrailing();
    }

    private static String resource(String name) {
        try (var input = DatabaseRelease.class.getResourceAsStream("/db/" + name)) {
            if (input == null) throw new IllegalStateException("Missing release resource");
            return new String(input.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException ex) {
            throw new IllegalStateException("Cannot read release resource", ex);
        }
    }

    private static String scalar(Statement stmt, String sql) throws SQLException {
        try (var row = stmt.executeQuery(sql)) {
            require(row.next(), "missing server metadata");
            return row.getString(1);
        }
    }

    private static void server(Connection c, Statement stmt, String schema, String login) throws SQLException {
        DatasourceGuard.requireCurrentMySql(c, stmt);
        require(schema != null && schema.matches("[a-z][a-z0-9_]{0,63}")
                && !Set.of("mysql", "sys", "information_schema", "performance_schema").contains(schema)
                && schema.equals(c.getCatalog()) && schema.equals(scalar(stmt, "select database()")), "target");
        require("26.10.0".equals(scalar(stmt, "select version()")), "unverified MySQL build");
        require(login.equals(scalar(stmt, "select substring_index(current_user(),'@',1)"))
                && scalar(stmt, "select substring_index(current_user(),'@',-1)").matches(
                        "(?:10[.][0-9]{1,3}|172[.](?:1[6-9]|2[0-9]|3[01])|192[.]168)(?:[.][0-9]{1,3}){2}|127[.]0[.]0[.]1")
                && "NONE".equals(scalar(stmt, "select current_role()")), "effective identity");
        require("1".equals(scalar(stmt, """
                select @@session.time_zone = '+08:00' and @@global.require_secure_transport
                   and not @@global.partial_revokes and not @@global.local_infile and @@session.character_set_connection='utf8mb4'
                   and find_in_set('STRICT_TRANS_TABLES', @@session.sql_mode)>0
                   and @@character_set_database='utf8mb4' and @@collation_database='utf8mb4_0900_ai_ci'
                """)), "session settings");
        try (var row = stmt.executeQuery("SHOW SESSION STATUS LIKE 'Ssl_version'")) {
            require(row.next() && Set.of("TLSv1.2", "TLSv1.3").contains(row.getString(2)), "encrypted session");
        }
    }

    private static Map<String, String> policy(String name) {
        Map<String, String> required = new TreeMap<>();
        resource(name).lines().filter(s -> !s.isBlank()).forEach(line -> {
            String[] fields = line.split(" ", 2);
            require(required.put(fields[0], fields[1]) == null, "duplicate privilege entry");
        });
        return required;
    }

    private static void privileges(Statement stmt, String db, String file) throws SQLException {
        var expected = policy(file);
        var actual = new TreeMap<String, String>();
        try (var grants = stmt.executeQuery("SHOW GRANTS")) {
            while (grants.next()) {
                String line = grants.getString(1);
                if (line.startsWith("GRANT USAGE ON *.* TO ") && !line.contains("WITH GRANT OPTION")) continue;
                int on = line.indexOf(" ON "), to = line.indexOf(" TO ");
                require(line.startsWith("GRANT ") && on > 6 && to > on && !line.contains("WITH GRANT OPTION"),
                        "unexpected role or delegation");
                String scope = line.substring(on + 4, to).replace("`", "");
                String table;
                if (scope.equals(db.replace("_", "\\_") + ".*")) {
                    table = "*";
                } else {
                    require(scope.startsWith(db + ".") && !scope.endsWith(".*"), "grant scope");
                    table = scope.substring(db.length() + 1);
                }
                String rights = line.substring(6, on).replace("`", "");
                require(actual.put(table, rights) == null, "duplicate grant");
            }
        }
        require(expected.equals(actual), "grants differ from " + file);
    }

    private static void shape(Statement stmt, int version) throws Exception {
        if (version == 0) {
            require("0".equals(scalar(stmt,
                    "select count(*) from information_schema.tables where table_schema=database()")), "nonempty schema");
            return;
        }
        var digest = MessageDigest.getInstance("SHA-256");
        var records = new java.util.ArrayList<String>();
        try (var rows = stmt.executeQuery(resource("catalog.sql"))) {
            while (rows.next()) {
                records.add(rows.getString(1) + "\t" + rows.getString(2) + "\n");
            }
        }
        records.sort(String::compareTo);
        records.forEach(s -> digest.update(s.getBytes(StandardCharsets.UTF_8)));
        require(HexFormat.of().formatHex(digest.digest()).equals(CATALOG.get(version)), "schema drift");
        int count = 0;
        try (var rows = stmt.executeQuery("SELECT installed_rank,version,checksum,success,type FROM "
                + HISTORY + " ORDER BY installed_rank")) {
            while (rows.next()) {
                require(count < version && rows.getInt(1) == count + 1
                        && Integer.toString(count + 1).equals(rows.getString(2)) && rows.getInt(3) == SUMS[count]
                        && rows.getBoolean(4) && "SQL".equals(rows.getString(5)), "history drift");
                count++;
            }
        }
        require(count == version, "incomplete history");
    }

    /** Runtime has SELECT only on flyway_schema_history. It may never apply pending migrations. */
    public static void validateRuntime(Flyway flyway, String login) {
        var config = flyway.getConfiguration();
        require(login != null && login.matches("ms_app_[ab]") && HISTORY.equals(config.getTable())
                && config.getSchemas().length == 0 && config.getDefaultSchema() == null, "runtime configuration");
        try (var conn = config.getDataSource().getConnection(); var stmt = conn.createStatement()) {
            String schema = conn.getCatalog();
            server(conn, stmt, schema, login);
            privileges(stmt, schema, "runtime.acl");
            require("1".equals(scalar(stmt, "SELECT IS_FREE_LOCK('" + LOCK + "')")), "release running");
            shape(stmt, SUMS.length);
        } catch (IllegalStateException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new IllegalStateException("Database contract unavailable. Check the release before starting.", ex);
        }
        flyway.validate();
        require(flyway.info().pending().length == 0, "pending SQL");
    }

    public static void migrate(Path directory) throws Exception {
        String host = localFile(directory, "host"), port = localFile(directory, "port");
        String schema = localFile(directory, "schema"), password = localFile(directory, "password");
        String user = "ms_migrate";
        int from = Integer.parseInt(localFile(directory, "from"));
        require(Set.of(0, 3, 4, 7).contains(from) && host.matches("[A-Za-z0-9.-]{1,253}")
                && port.matches("[0-9]{1,5}") && Integer.parseInt(port) > 0 && Integer.parseInt(port) <= 65535
                && schema.matches("[a-z][a-z0-9_]{0,63}") && password.length() >= 32, "release input");
        String url = "jdbc:mysql://" + host + ":" + port + "/" + schema
                + "?sslMode=VERIFY_IDENTITY&allowPublicKeyRetrieval=false&connectionTimeZone=%2B08:00"
                + "&forceConnectionTimeZoneToSession=true&characterEncoding=utf8&connectTimeout=8000";
        var source = new DriverManagerDataSource(url, user, password);
        var flyway = Flyway.configure().dataSource(source).cleanDisabled(true).createSchemas(false)
                .validateMigrationNaming(true).validateOnMigrate(true).baselineOnMigrate(false)
                .outOfOrder(false).ignoreMigrationPatterns(new String[0]).load();
        try (var conn = source.getConnection(); var stmt = conn.createStatement()) {
            server(conn, stmt, schema, user);
            privileges(stmt, schema, "from-" + from + ".acl");
            require("1".equals(scalar(stmt, "SELECT GET_LOCK('" + LOCK + "',0)")), "release already running");
            shape(stmt, from);
            var all = flyway.info().all();
            require(all.length == SUMS.length, "unreviewed migration set");
            for (int i = 0; i < all.length; i++) {
                require(all[i].getVersion() != null && Integer.toString(i + 1).equals(all[i].getVersion().getVersion())
                        && Integer.valueOf(SUMS[i]).equals(all[i].getChecksum()), "migration checksum");
            }
            if (from < SUMS.length) {
                require(flyway.migrate().migrationsExecuted == SUMS.length - from, "unexpected migration count");
            }
            flyway.validate();
            shape(stmt, SUMS.length);
            System.out.println("Database release validated, source V" + from + ", target V" + SUMS.length);
        }
    }
}
