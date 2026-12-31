import com.example.aichinese.service.OutboundCostGuard;
import java.nio.file.Files;
import java.nio.file.Path;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** Runs the actual scheduled method against the freshly restored, isolated copy. */
class DatabaseJob {
    public static void main(String[] args) throws Exception {
        String port = System.getenv("MS_QA_PORT");
        Path data = Path.of(System.getenv("MS_QA_DIR")).toRealPath();
        Path dir = Path.of(System.getenv("DB_CREDENTIALS_DIR")).toRealPath();
        if (!port.matches("[0-9]{1,5}") || !data.getParent().getFileName().toString().startsWith("spark-qa-")
                || !data.getFileName().toString().equals("mysql") || !dir.getParent().equals(data.getParent())
                || !Files.readString(dir.resolve("spring.datasource.username")).equals("ms_app_a")) {
            throw new IllegalArgumentException("Isolated fixture only");
        }
        var ds = new DriverManagerDataSource("jdbc:mysql://127.0.0.1:" + port
                + "/mslab?sslMode=VERIFY_IDENTITY&allowPublicKeyRetrieval=false&connectionTimeZone=%2B08:00"
                + "&forceConnectionTimeZoneToSession=true", "ms_app_a", Files.readString(dir.resolve("spring.datasource.password")));
        try (var c = ds.getConnection(); var q = c.createStatement()) {
            try (var r = q.executeQuery("SELECT @@datadir,@@port,(SELECT count(*) FROM cost_reservations)")) {
                if (!r.next() || !Path.of(r.getString(1)).toRealPath().equals(data) || !port.equals(r.getString(2))
                        || r.getInt(3) != 0) throw new IllegalStateException("Unexpected timer target");
            }
            q.executeUpdate("""
                    INSERT INTO cost_reservations(service,feature,actor,fingerprint,reserved_at,usage_day,amount,outcome)
                    VALUES ('MAIL','aged',random_bytes(32),random_bytes(32),unix_timestamp()-36*86400,
                            curdate()-interval 36 day,1,'SUCCESS'),
                           ('MAIL','current',random_bytes(32),random_bytes(32),unix_timestamp(),curdate(),1,'SUCCESS')
                    """);
            var job = new OutboundCostGuard(ds, true, java.util.UUID.randomUUID().toString());
            job.expireUsage();
            job.expireUsage();
            try (var r = q.executeQuery("select feature from cost_reservations")) {
                if (!r.next() || !"current".equals(r.getString(1)) || r.next()) {
                    throw new IllegalStateException("Unexpected reservation retention");
                }
            }
        }
    }
}
