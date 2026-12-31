package com.example.aichinese.service.account;

import static com.example.aichinese.service.SecureTokens.sha256Hex;

import java.time.LocalDateTime;
import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.util.AfterCommit;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@Service
@RequiredArgsConstructor
@Slf4j
public class AdminSessions {
    private final JdbcTemplate db;
    private final AdminAuthenticator authenticator;
    private final AuditLogService audit;
    private final com.example.aichinese.repository.RefreshTokenRepository refresh;

    public record Device(String ref, String label, LocalDateTime started, LocalDateTime seen, boolean current) {}
    public record Overview(boolean configured, boolean enrolled, boolean required, int remaining,
                           LocalDateTime expires, int readyAdmins, List<Device> sessions) {}

    public static void signal(String event) {
        AfterCommit.run(() -> log.info("MS_ADMIN_SECURITY event={}", event));
    }

    private String device() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)) return "Unknown";
        String agent = attrs.getRequest().getHeader("User-Agent");
        if (agent == null) return "Unknown";
        String browser = agent.contains("Edg/") ? "Edge" : agent.contains("Firefox/") ? "Firefox"
                : agent.contains("Chrome/") ? "Chrome" : agent.contains("Safari/") ? "Safari" : "Other";
        String system = agent.contains("Windows") ? "Windows" : agent.contains("Android") ? "Android"
                : agent.contains("Mac OS") ? "Mac" : agent.contains("Linux") ? "Linux" : "Other";
        return browser + " / " + system;
    }

    void opened(User user, String family, boolean verified) {
        if (user.orderedRoleNames().noneMatch(RoleName.ADMIN::equals)) return;
        long id = user.getId();
        LocalDateTime now = LocalDateTime.now();
        String label = device();
        db.update("delete from admin_sessions where user_id=? and started_at<=?", id, now.minusDays(30));
        boolean novel = db.queryForObject("select count(*) from admin_sessions where user_id=? and label=?",
                Integer.class, id, label) == 0;
        db.update("""
                insert into admin_sessions(family_id,user_id,label,started_at,seen_at,with_factor)
                values(?,?,?,?,?,?)
                """, family, id, label, now, now, verified);
        if (verified || authenticator.configured()) {
            String event = novel ? "ADMIN_NEW_DEVICE" : "ADMIN_LOGIN";
            audit.record(user, event, AuditLogService.TARGET_USER, id, "Administrator sign-in from " + label);
            signal(event);
        }
    }

    private record State(LocalDateTime start, LocalDateTime seen, LocalDateTime step, boolean verified, String label) {}

    /** A refresh, poll or passive read cannot keep the session alive indefinitely. */
    @org.springframework.transaction.annotation.Transactional(noRollbackFor = ResponseStatusException.class)
    public void check(long id, String family, boolean touch, boolean sensitive) {
        LocalDateTime now = LocalDateTime.now();
        State state = db.query("""
                select started_at,seen_at,verified_until,with_factor,label from admin_sessions
                where user_id=? and family_id=?
                """, (row, n) -> new State(row.getObject(1, LocalDateTime.class), row.getObject(2, LocalDateTime.class),
                row.getObject(3, LocalDateTime.class), row.getBoolean(4), row.getString(5)), id, family)
                .stream().findFirst().orElse(null);
        boolean needsFactor = authenticator.required || db.queryForObject(
                "select count(*) from admin_factors where user_id=?", Integer.class, id) > 0;
        if (state == null || (needsFactor && !state.verified()) || !state.start().isAfter(now.minusHours(12))
                || !state.seen().isAfter(now.minusMinutes(30))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Session expired.");
        }
        if (state.verified() && !device().equals(state.label())) {
            if (refresh.revokeActiveTokenFamilyOfUser(id, family, now) > 0) {
                audit.rejectedAdminProof("ADMIN_DEVICE_MISMATCH", id);
                log.warn("MS_ADMIN_SECURITY event=ADMIN_DEVICE_MISMATCH");
            }
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Session expired.");
        }
        if (touch && state.seen().isBefore(now.minusSeconds(30))) {
            db.update("update admin_sessions set seen_at=? where family_id=? and seen_at<?", now, family, now);
        }
        if (sensitive && needsFactor && (state.step() == null || !state.step().isAfter(now))) {
            throw new ResponseStatusException(HttpStatus.PRECONDITION_REQUIRED, "Verify this operation.");
        }
    }

    public void elevate(SecurityUserDetails principal) {
        if (db.update("""
                update admin_sessions set verified_until=? where family_id=? and user_id=? and with_factor=true
                """, LocalDateTime.now().plusMinutes(5), principal.getSessionId(), principal.getUserId()) != 1) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Session expired.");
        }
    }

    public Overview overview(SecurityUserDetails principal) {
        long id = principal.getUserId();
        LocalDateTime now = LocalDateTime.now();
        List<LocalDateTime> codes = db.query(
                "select expires_at from admin_recovery_codes where user_id=? and expires_at>? order by expires_at",
                (rs, i) -> rs.getObject(1, LocalDateTime.class), id, now);
        List<Device> devices = db.query("""
                select family_id,label,started_at,seen_at from admin_sessions s
                where user_id=? and started_at>? and seen_at>? and exists (
                select 1 from refresh_tokens t where t.user_id=s.user_id and t.family_id=s.family_id
                and t.revoked_at is null and t.expires_at>?) order by started_at desc
                """, (rs, i) -> new Device(sha256Hex(rs.getString(1)), rs.getString(2),
                rs.getObject(3, LocalDateTime.class), rs.getObject(4, LocalDateTime.class),
                principal.getSessionId().equals(rs.getString(1))), id, now.minusHours(12), now.minusMinutes(30), now);
        int ready = db.queryForObject("""
                select count(distinct u.id) from users u join user_roles ur on ur.user_id=u.id
                join roles r on r.id=ur.role_id join admin_recovery_codes c on c.user_id=u.id
                where u.active=1 and u.deleted_at is null and r.name='ADMIN' and c.expires_at>?
                """, Integer.class, now);
        boolean enrolled = db.queryForObject("select count(*) from admin_factors where user_id=?", Integer.class, id)>0;
        return new Overview(authenticator.configured(), enrolled, authenticator.required, codes.size(),
                codes.isEmpty() ? null : codes.getFirst(), ready, devices);
    }

    public String remoteFamily(SecurityUserDetails principal, String ref) {
        return db.queryForList("select family_id from admin_sessions where user_id=?", String.class, principal.getUserId())
                .stream().filter(f -> !f.equals(principal.getSessionId()) && sha256Hex(f).equals(ref))
                .findFirst().orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Session unavailable."));
    }
}
