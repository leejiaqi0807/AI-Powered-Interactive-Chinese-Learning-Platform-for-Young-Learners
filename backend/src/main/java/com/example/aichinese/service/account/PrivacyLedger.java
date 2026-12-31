package com.example.aichinese.service.account;

import java.util.EnumMap;
import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import com.example.aichinese.entity.User;
import com.example.aichinese.security.SecurityUserDetails;
import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class PrivacyLedger {
    public static final String VERSION = "P05-2026-12-30.1";
    public enum Purpose { TEXT, IMAGE, SPEECH }
    public record Settings(long owner, String version, Map<Purpose, Boolean> choices) {}
    private final JdbcTemplate db;
    private final CurrentAccount accounts;

    public void requireVersion(String version) {
        if (!VERSION.equals(version)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Privacy notice changed. Reload this page.");
        }
    }

    public void record(User user, String purpose, String decision, String language) {
        db.update("""
                INSERT INTO privacy_events(user_id,purpose,policy_version,decision,language_code,recorded_at)
                VALUES (?,?,?,?,?,UTC_TIMESTAMP(6))
                """, user.getId(), purpose, VERSION, decision, language);
    }

    // An unknown purpose, a previous notice or an absent choice never authorises a transfer.
    public boolean allows(Long owner, Purpose purpose) {
        return Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM privacy_choices
                WHERE user_id=? AND purpose=? AND policy_version=? AND allowed=1)
                """, Boolean.class, owner, purpose.name(), VERSION));
    }

    @Transactional(isolation = org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public Settings get(SecurityUserDetails principal) {
        return settings(accounts.lockForRead(principal));
    }

    private Settings settings(User user) {
        Map<Purpose, Boolean> values = new EnumMap<>(Purpose.class);
        db.query("SELECT purpose,allowed FROM privacy_choices WHERE user_id=? AND policy_version=?",
                row -> { values.put(Purpose.valueOf(row.getString(1)), row.getBoolean(2)); }, user.getId(), VERSION);
        return new Settings(user.getId(), VERSION, values);
    }

    // Re-read the winning choice after waiting for the account write lock, including a queued withdrawal.
    @Transactional(isolation = org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public Settings change(SecurityUserDetails principal, long owner, Purpose purpose,
                           boolean allowed, String version, String language) {
        requireVersion(version);
        User user = accounts.lock(principal);
        if (user.getId() != owner) throw new ResponseStatusException(HttpStatus.CONFLICT, "Account changed.");
        if (!Boolean.valueOf(allowed).equals(settings(user).choices().get(purpose))) {
            db.update("""
                    INSERT INTO privacy_choices(user_id,purpose,policy_version,allowed,changed_at)
                    VALUES(?,?,?,?,UTC_TIMESTAMP(6))
                    ON DUPLICATE KEY UPDATE policy_version=?,allowed=?,changed_at=UTC_TIMESTAMP(6)
                    """, owner, purpose.name(), VERSION, allowed, VERSION, allowed);
            record(user, purpose.name(), allowed ? "ALLOW" : "DENY", language);
        }
        return settings(user);
    }

    void erase(Long owner) {
        db.update("DELETE FROM privacy_choices WHERE user_id=?", owner);
        db.update("UPDATE privacy_events SET user_id=NULL WHERE user_id=?", owner);
        db.update("DELETE FROM password_reset_tokens WHERE user_id=?", owner);
        db.update("UPDATE learning_mistakes m JOIN student_profiles s ON s.id=m.student_id "
                + "SET m.your_answer=NULL WHERE s.user_id=?", owner);
        db.update("UPDATE quiz_attempt_answers a JOIN quiz_attempts q ON a.quiz_attempt_id=q.id "
                + "JOIN student_profiles s ON s.id=q.student_id SET a.answer_text=NULL WHERE s.user_id=?", owner);
    }
}
