package com.example.aichinese.service.account;

import static com.example.aichinese.service.SecureTokens.sha256Hex;
import static com.example.aichinese.service.account.AdminAuthenticator.equal;
import static com.example.aichinese.service.account.AdminAuthenticator.match;

import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Stream;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.DtoNormalization;
import com.example.aichinese.dto.auth.MaxUtf8Bytes;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.EmailChangeTokenRepository;
import com.example.aichinese.repository.PasswordResetTokenRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.LoginAttemptLimiter;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.util.AfterCommit;
import com.example.aichinese.util.TextUtils;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@Service
@Slf4j
@RequiredArgsConstructor
public class AdminFactors {
    private final AdminAuthenticator authenticator;
    private final org.springframework.beans.factory.ObjectProvider<java.time.Clock> clock;

    private long seconds() {
        return clock.getIfAvailable(java.time.Clock::systemUTC).instant().getEpochSecond();
    }
    private final JdbcTemplate db;
    private final AdminProofLimits limits;
    private final AuditLogService audit;
    private final UserRepository users;
    private final EntityManager em;
    private final LoginAttemptLimiter attempts;
    private final PasswordEncoder passwords;
    private final RefreshTokenService tokens;
    private final EmailChangeTokenRepository emailChanges;
    private final PasswordResetTokenRepository resets;

    public enum Action { SETUP, REPLACE, RESCUE, FINISH, PASSWORD }

    public record Proof(@NotNull Action action, @Size(max=150) String email, @MaxUtf8Bytes String password,
                        @Size(max=80) String permit, @Size(max=6) String otp, @Size(max=64) String recoveryCode,
                        @Size(max=64) String enrollmentToken, @MaxUtf8Bytes String confirmPassword) {
        @Override public String toString() { return "Proof[redacted]"; }
    }

    public record Kit(String enrollmentToken, String manualKey, List<String> recoveryCodes) {
        @Override public String toString() { return "Kit[redacted]"; }
    }

    private record Pending(byte[] encrypted, String digests) {}

    public boolean enrolled(long id) {
        return db.queryForObject("select count(*) from admin_factors where user_id=?", Integer.class, id) == 1;
    }

    public boolean recoveryReady(long id) {
        return db.queryForObject("select count(*) from admin_recovery_codes where user_id=? and expires_at>?",
                Integer.class, id, LocalDateTime.now()) > 0;
    }

    // Call only with the account write lock held. Verify before issuing any JWT or refresh cookie.
    boolean signIn(User user, String otp) {
        if (!enrolled(user.getId())) {
            if (authenticator.required) throw denied();
            return false;
        }
        if (otp == null || otp.isBlank()) {
            throw new ResponseStatusException(HttpStatus.PRECONDITION_FAILED, "Authenticator required.");
        }
        verify(user, otp);
        return true;
    }

    public void verify(User user, String otp) {
        long id = user.getId();
        limits.check(id);
        long step = db.query("select sealed_seed,last_step from admin_factors where user_id=?", (rs, i) -> {
            byte[] seed = authenticator.open(id, rs.getBytes(1), false);
            try {
                return match(seed, otp, rs.getLong(2), seconds());
            } finally {
                Arrays.fill(seed, (byte) 0);
            }
        }, id).stream().findFirst().orElse(-1L);
        if (step < 0 || db.update("update admin_factors set last_step=? where user_id=? and last_step<?",
                step, id, step) != 1) reject(id);
        limits.clear(id);
    }

    /** No branch returns a session. All requests, including FINISH, re-check account availability. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Kit recover(Proof proof, String ip) {
        if (!authenticator.configured()) throw denied();
        if (proof.action() == Action.FINISH) {
            finish(proof);
            return null;
        }
        String email = TextUtils.normalizeEmail(proof.email());
        if (email == null || email.isBlank() || proof.password() == null || proof.password().isBlank()
                || !attempts.retryAfter(email, ip).isZero()) throw denied();

        User user = users.findByEmail(email).orElse(null);
        boolean reset = proof.action() == Action.PASSWORD;
        String checked = user == null ? null : user.getPasswordHash();
        boolean correct = reset || (checked != null && passwords.matches(proof.password(), checked));
        if (user == null || !correct) {
            if (user == null && !reset) passwords.encode(proof.password());
            attempts.recordFailure(email, ip);
            throw denied();
        }
        em.refresh(user, LockModeType.PESSIMISTIC_WRITE);
        if (!email.equals(user.getEmail()) || !checked.equals(user.getPasswordHash())
                || !AccountGuards.isAvailable(user) || user.requirePrimaryRole() != RoleName.ADMIN) throw denied();
        long id = user.getId();
        boolean active = enrolled(id);
        if (reset) {
            // A high-entropy offline proof gates the online OTP check. Knowing an address cannot lock out its owner.
            if (!active || !consumeCode(id, proof.recoveryCode())) {
                attempts.recordFailure(email, ip);
                throw denied();
            }
            String next = proof.password();
            if (next.codePointCount(0, next.length()) < Math.max(12, DtoNormalization.MIN_PASSWORD_CODE_POINTS)
                    || !next.equals(proof.confirmPassword()) || passwords.matches(next, checked)) throw denied();
            verify(user, proof.otp());
            user.setPasswordHash(passwords.encode(next));
            invalidate(user, "ADMIN_PASSWORD_RECOVERED");
            return null;
        }

        limits.check(id);
        switch (proof.action()) {
            case SETUP -> {
                if (active || user.getEmailVerifiedAt() == null
                        || !authenticator.approved(id, user.getSessionVersion(), proof.permit())) reject(id);
            }
            case REPLACE -> verify(user, proof.otp());
            case RESCUE -> {
                if (!active || !consumeCode(id, proof.recoveryCode())) reject(id);
            }
            default -> throw denied();
        }
        // Replace only a pending challenge. The previous authenticator survives a lost response.
        String handle = SecureTokens.newRawToken();
        byte[] seed = authenticator.seed();
        try {
            List<String> codes = Stream.generate(() -> SecureTokens.newHexToken().substring(0, 32)).limit(10).toList();
            String hashes = String.join(",", codes.stream().map(SecureTokens::sha256Hex).toList());
            db.update("delete from admin_enrollments where user_id=?", id);
            db.update("""
                    insert into admin_enrollments(user_id,handle_digest,sealed_seed,code_digests,account_version,expires_at)
                    values(?,?,?,?,?,?)
                    """, id, sha256Hex(handle), authenticator.seal(id, seed, true), hashes, user.getSessionVersion(),
                    LocalDateTime.now().plusMinutes(10));
            event(user, "ADMIN_" + proof.action() + "_STARTED");
            return new Kit(handle, authenticator.manualKey(seed), codes);
        } finally {
            Arrays.fill(seed, (byte) 0);
        }
    }

    private boolean consumeCode(long id, String code) {
        return code != null && code.length() == 32 &&
                db.update("delete from admin_recovery_codes where user_id=? and digest=? and expires_at>?",
                        id, sha256Hex(code), LocalDateTime.now()) == 1;
    }

    private void finish(Proof proof) {
        if (proof.enrollmentToken() == null) throw denied();
        String hash = sha256Hex(proof.enrollmentToken());
        long id = db.query("select user_id from admin_enrollments where handle_digest=?",
                (rs, i) -> rs.getLong(1), hash).stream().findFirst().orElseThrow(AdminFactors::denied);
        User user = users.findWithWriteLockById(id).orElseThrow(AdminFactors::denied);
        if (!AccountGuards.isAvailable(user) || user.requirePrimaryRole() != RoleName.ADMIN) throw denied();
        limits.check(id);
        LocalDateTime now = LocalDateTime.now();
        Pending pending = db.query("""
                select sealed_seed,code_digests from admin_enrollments
                where user_id=? and handle_digest=? and account_version=? and expires_at>?
                """, (rs, i) -> new Pending(rs.getBytes(1), rs.getString(2)), id, hash, user.getSessionVersion(), now)
                .stream().findFirst().orElseThrow(AdminFactors::denied);
        String[] codes = pending.digests().split(",");
        byte[] seed = authenticator.open(id, pending.encrypted(), true);
        try {
            long step = match(seed, proof.otp(), -1, seconds());
            if (step < 0 || proof.recoveryCode() == null || !equal(codes[0], sha256Hex(proof.recoveryCode()))) reject(id);
            db.update("delete from admin_factors where user_id=?", id);
            db.update("insert into admin_factors(user_id,sealed_seed,last_step,activated_at) values(?,?,?,?)",
                    id, authenticator.seal(id, seed, false), step, now);
            for (String digest : codes) {
                db.update("insert into admin_recovery_codes(user_id,digest,expires_at) values(?,?,?)",
                        id, digest, now.plusDays(365));
            }
            if (!consumeCode(id, proof.recoveryCode())) throw denied();
            invalidate(user, "ADMIN_FACTOR_ACTIVATED");
        } finally {
            Arrays.fill(seed, (byte) 0);
        }
    }

    private void invalidate(User user, String action) {
        long id = user.getId();
        tokens.invalidateSessions(user);
        LocalDateTime now = LocalDateTime.now();
        resets.retireOpenTokensForUser(id, now);
        emailChanges.retireOpenTokensForUser(id, now);
        db.update("delete from admin_enrollments where user_id=?", id);
        limits.clear(id);
        event(user, action);
    }

    public void event(User user, String event) {
        audit.record(user, event, AuditLogService.TARGET_USER, user.getId(), "Administrator security event.");
        AfterCommit.run(() -> log.warn("MS_ADMIN_SECURITY event={}", event));
    }

    private void reject(long id) {
        limits.fail(id);
        throw denied();
    }

    private static ResponseStatusException denied() {
        return new ResponseStatusException(HttpStatus.FORBIDDEN, "Verification unsuccessful.");
    }
}
