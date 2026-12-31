package com.example.aichinese.service.account;

import java.time.Duration;
import java.time.LocalDateTime;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.exception.RetryLaterException;
import com.example.aichinese.service.AuditLogService;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@Slf4j
@Service
@RequiredArgsConstructor
public class AdminProofLimits {
    private final JdbcTemplate db;
    private final AuditLogService audit;

    // Serialised by the outer account lock. A rollback or server restart must not reset this window.
    public void check(long id) {
        LocalDateTime now = LocalDateTime.now();
        db.query("select until_at from admin_proof_limits where user_id=? and failures>=5 and until_at>?",
                (rs, i) -> rs.getTimestamp(1).toLocalDateTime(), id, now).stream().findFirst().ifPresent(end -> {
                    throw new RetryLaterException("Too many verification attempts.", Duration.between(now, end));
                });
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void fail(long id) {
        LocalDateTime now = LocalDateTime.now();
        db.update("delete from admin_proof_limits where user_id=? and until_at<=?", id, now);
        db.update("""
                insert into admin_proof_limits(user_id,failures,until_at) values(?,1,?)
                on duplicate key update until_at=if(failures=4,?,until_at), failures=failures+1
                """, id, now.plusMinutes(15), now.plusMinutes(15));
        int n = db.queryForObject("select failures from admin_proof_limits where user_id=?", Integer.class, id);
        if (n == 1 || n == 5) {
            String event = n == 5 ? "ADMIN_PROOF_LOCKED" : "ADMIN_PROOF_REJECTED";
            audit.rejectedAdminProof(event, id);
            log.warn("MS_ADMIN_SECURITY event={}", event);
        }
    }

    void clear(long id) {
        db.update("delete from admin_proof_limits where user_id=?", id);
    }
}
