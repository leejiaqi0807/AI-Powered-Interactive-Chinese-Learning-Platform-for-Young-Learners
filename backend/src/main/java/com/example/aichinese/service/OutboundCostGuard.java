package com.example.aichinese.service;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.sql.Date;
import java.sql.Statement;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Locale;
import java.util.Objects;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import javax.sql.DataSource;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.service.ai.AiProviderPrompt;
import com.example.aichinese.service.ai.AiTextTarget;

import lombok.extern.slf4j.Slf4j;

/** Reserve before I/O. Unknown outcomes keep the reservation. No DB lock spans a network call. */
@Component
@Slf4j
public final class OutboundCostGuard {
    private static final ZoneId LOCAL = ZoneId.of("Asia/Kuala_Lumpur");
    private final boolean enabled;
    private final byte[] key;
    private final JdbcTemplate db;
    private final TransactionTemplate tx;

    public OutboundCostGuard(DataSource source, @Value("${app.cost.enabled:false}") boolean enabled,
            @Value("${app.security.jwt.secret:}") String salt) {
        this.enabled = enabled;
        key = salt.getBytes(StandardCharsets.UTF_8);
        if (enabled && key.length < 32) throw new IllegalStateException("Cost guard requires a server secret");
        // Bind reservations to their own connection even when an enclosing JPA operation rolls back.
        var ledger = new org.springframework.jdbc.datasource.DelegatingDataSource(source);
        db = new JdbcTemplate(ledger);
        db.setQueryTimeout(3);
        tx = new TransactionTemplate(new DataSourceTransactionManager(ledger));
        tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        tx.setTimeout(4);
    }

    @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 3600000, initialDelay = 180000)
    public void expireUsage() {
        if (enabled) db.update("DELETE FROM cost_reservations WHERE reserved_at < UNIX_TIMESTAMP()-3024000 LIMIT 1000");
    }

    public boolean enabled() { return enabled; }

    // USD 4/20 per million tokens. RM 4.30 per dollar includes a buffer over the 4.157 reference.
    static long quote(long input, long output) {
        return (Math.addExact(Math.multiplyExact(input, 172), Math.multiplyExact(output, 860)) + 9) / 10;
    }

    public Permit text(long actor, AiTextTarget target, AiProviderPrompt prompt, int maxTokens) {
        if (!enabled) return ignored();
        if (!"anthropic".equals(target.provider()) || !"claude-opus-5-5".equals(target.model())
                || !"https://api.anthropic.com".equals(target.baseUrl().replaceAll("/+$", ""))) {
            return decline("CLAUDE");
        }
        String feature = prompt.image() == null ? prompt.featureKey() : "HANDWRITING_CHECK";
        long input = 2048L + bytes(prompt.userPrompt()) + bytes(prompt.systemInstruction());
        for (var turn : prompt.messageHistory()) input += 64L + bytes(turn.content());
        if (prompt.image() != null) input += 8192;
        return reserve("CLAUDE", feature, Long.toString(actor), quote(input, maxTokens),
                prompt.userPrompt(), prompt.image() == null ? null : prompt.image().data());
    }

    public Permit speech(long actor, String reference, byte[] audio, boolean paragraph) {
        if (!enabled) return ignored();
        long words = reference.codePoints().filter(Character::isLetterOrDigit).count();
        long units = Math.max((audio.length + 1_919_999L) / 1_920_000L,
                paragraph ? Math.max(1, (words + 19) / 20) : 1);
        return reserve("SPEECH", "PRONUNCIATION_CHECK", Long.toString(actor), units, reference, audio);
    }

    public Permit mail(String address, String subject, String body) {
        if (!enabled) return ignored();
        return reserve("MAIL", "TRANSACTIONAL", address.trim().toLowerCase(Locale.ROOT),
                1, subject + "\n" + body, null);
    }

    private int bytes(String s) { return s == null ? 0 : s.getBytes(StandardCharsets.UTF_8).length; }

    private byte[] digest(String purpose, String s, byte[] payload) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            mac.update(("mandarinspark/cost/v1/" + purpose + "\0").getBytes(StandardCharsets.UTF_8));
            mac.update(s.getBytes(StandardCharsets.UTF_8));
            mac.update((byte) 0);
            return mac.doFinal(payload == null ? new byte[0] : payload);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Cannot initialize the request counter");
        }
    }

    private long number(String sql, Object... args) {
        return Objects.requireNonNull(db.queryForObject(sql, Long.class, args));
    }

    private Permit decline(String service) {
        try {
            db.update("UPDATE cost_service_state SET declined=declined+1,last_decline=UNIX_TIMESTAMP() WHERE service=?", service);
        } catch (RuntimeException e) {
            log.warn("Cost counter unavailable. Outbound request refused.");
        }
        return new Permit(service, -1, 0);
    }

    private Permit ignored() { return new Permit("", 0, 0); }

    private Permit reserve(String service, String feature, String id, long units, String content, byte[] payload) {
        try {
            boolean mail = service.equals("MAIL");
            byte[] actor = digest(mail ? "recipient" : "user", id, null);
            byte[] fingerprint = digest(service + "/" + feature + "/" + id, content, payload);
            Long result = tx.execute(status -> {
                number("SELECT blocked_until FROM cost_service_state WHERE service='ALL' FOR UPDATE");
                long now = number("SELECT UNIX_TIMESTAMP()");
                if (number("SELECT blocked_until FROM cost_service_state WHERE service=?", service) > now) return -1L;
                var day = Instant.ofEpochSecond(now).atZone(mail ? ZoneOffset.UTC : LOCAL).toLocalDate();
                Date today = Date.valueOf(day);
                Date month = Date.valueOf(day.withDayOfMonth(1));
                long daily = switch (service) {
                    case "CLAUDE" -> 8_000_000L;
                    case "SPEECH" -> 30L;
                    default -> 90L;
                };
                long monthly = service.equals("CLAUDE") ? 80_000_000L : service.equals("SPEECH") ? 300L : 2700L;
                String sum = "SELECT COALESCE(SUM(amount),0) FROM cost_reservations WHERE service=? AND usage_day>=?";
                if (units <= 0 || units > daily || number(sum, service, today) + units > daily
                        || number(sum, service, month) + units > monthly) return -1L;
                if (!mail) {
                    String byActor = "SELECT COUNT(*) FROM cost_reservations WHERE actor=? AND ";
                    if (number(byActor + "usage_day>=?", actor, today) >= 20
                            || number(byActor + "reserved_at>?", actor, now - 60) >= 5
                            || number(byActor + "usage_day>=? AND feature=?", actor, today, feature) >= 10) return -1L;
                }
                if (number("SELECT COUNT(*) FROM cost_reservations WHERE fingerprint=? AND (reserved_at>? OR "
                        + "(outcome='PENDING' AND reserved_at>?))", fingerprint, now - 10, now - 120) > 0) return -1L;
                var holder = new GeneratedKeyHolder();
                db.update(c -> {
                    var stmt = c.prepareStatement("INSERT INTO cost_reservations "
                            + "(service,feature,actor,fingerprint,reserved_at,usage_day,amount,outcome) "
                            + "VALUES (?,?,?,?,?,?,?,'PENDING')", Statement.RETURN_GENERATED_KEYS);
                    stmt.setString(1, service);
                    stmt.setString(2, feature);
                    stmt.setBytes(3, actor);
                    stmt.setBytes(4, fingerprint);
                    stmt.setLong(5, now);
                    stmt.setDate(6, today);
                    stmt.setLong(7, units);
                    return stmt;
                }, holder);
                return Objects.requireNonNull(holder.getKey()).longValue();
            });
            return result == null || result <= 0 ? decline(service) : new Permit(service, result, units);
        } catch (RuntimeException ex) {
            log.warn("Cost reservation unavailable for {}. Outbound request refused.", service);
            return new Permit(service, -1, 0);
        }
    }

    public final class Permit implements AutoCloseable {
        private final String service;
        private final long id;
        private final long reserved;
        private boolean settled;
        private Permit(String service, long id, long reserved) {
            this.service = service;
            this.id = id;
            this.reserved = reserved;
        }
        public boolean allowed() { return id >= 0; }
        public void complete(boolean success) { settle(success ? "SENT" : "ERROR", null, null, false); }
        public void tokens(int input, int output) {
            if (input >= 0 && output >= 0 && input + (long) output > 0) settle("SENT", input, output, false);
        }
        public void upstreamRejected() { settle("REJECTED", null, null, true); }
        @Override public void close() { settle("ERROR", null, null, false); }

        private void settle(String outcome, Integer input, Integer output, boolean pause) {
            if (id <= 0 || settled) return;
            settled = true;
            long actual = input == null ? reserved : quote(input, output);
            try {
                tx.executeWithoutResult(status -> {
                    number("SELECT blocked_until FROM cost_service_state WHERE service='ALL' FOR UPDATE");
                    db.update("UPDATE cost_reservations SET amount=?,outcome=?,input_tokens=?,output_tokens=? "
                            + "WHERE id=? AND outcome='PENDING'", actual, outcome, input, output, id);
                    if (pause || actual > reserved || ("ERROR".equals(outcome)
                            && number("SELECT COUNT(*) FROM cost_reservations WHERE service=? AND outcome='ERROR' "
                            + "AND reserved_at>=UNIX_TIMESTAMP()-60", service) >= 3)) {
                        db.update("UPDATE cost_service_state SET blocked_until=GREATEST(blocked_until,UNIX_TIMESTAMP()+300) "
                                + "WHERE service=?", service);
                    }
                });
            } catch (RuntimeException ex) {
                log.warn("Cost settlement unavailable for {}. Reservation retained.", service);
            }
        }
    }
}
