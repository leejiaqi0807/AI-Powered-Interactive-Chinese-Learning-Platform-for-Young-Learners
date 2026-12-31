import java.nio.file.Path;
import java.sql.DriverManager;
import org.flywaydb.core.Flyway;

/** Test fixture, compiled outside the application. Only an empty, verified loopback QA database. */
class DatabaseBaseline {
    public static void main(String[] args) throws Exception {
        String port = System.getenv("MS_QA_PORT");
        Path dir = Path.of(System.getenv("MS_QA_DIR")).toRealPath();
        if (!port.matches("[0-9]{1,5}") || !dir.getParent().getFileName().toString().startsWith("spark-qa-")
                || !dir.getFileName().toString().equals("mysql") || !args[0].matches("3|4|7")) {
            throw new IllegalArgumentException("Isolated fixture only");
        }
        String url = "jdbc:mysql://127.0.0.1:" + port + "/mslab?sslMode=VERIFY_IDENTITY"
                + "&connectionTimeZone=%2B08:00&forceConnectionTimeZoneToSession=true";
        String password = System.getenv("DB_PASSWORD");
        try (var db = DriverManager.getConnection(url, "root", password);
             var check = db.createStatement(); var r = check.executeQuery(
                     "SELECT @@datadir, @@port, (select count(*) from information_schema.tables where table_schema=database())")) {
            if (!r.next() || !Path.of(r.getString(1)).toRealPath().equals(dir)
                    || !r.getString(2).equals(port) || r.getInt(3) != 0) {
                throw new IllegalStateException("Refusing unknown MySQL instance");
            }
        }
        var flyway = Flyway.configure().dataSource(url, "root", password).target(args[0]).load();
        if (flyway.migrate().migrationsExecuted != Integer.parseInt(args[0])) {
            throw new IllegalStateException("Incomplete fixture");
        }
    }
}
