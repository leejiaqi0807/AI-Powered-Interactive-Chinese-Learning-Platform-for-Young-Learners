package com.example.aichinese.service.admin;

import static com.example.aichinese.service.AuditLogService.TARGET_USER;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;

import org.springframework.data.support.PageableExecutionUtils;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.audit.AuditEntryResponse;
import com.example.aichinese.dto.audit.AuditQueryParams;
import com.example.aichinese.repository.AuditLogRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.account.AccountDeletionService;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.util.CsvWriter;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.TextUtils;

import jakarta.persistence.EntityManager;
import jakarta.persistence.TypedQuery;
import lombok.RequiredArgsConstructor;

/** The admin audit log: search with filters, one entry, the actions in use, an account's entries and CSV export. */
@Service
@RequiredArgsConstructor
public class AuditLogQueryService {

    /** Upper bound of one CSV export (about a year of a busy platform's admin activity). */
    private static final int MAX_EXPORT_ROWS = 5000;
    private static final int RECENT_ENTRY_LIMIT = 5;

    private final AuditLogRepository auditLogRepository;
    private final AuditLogService auditLogService;
    private final CurrentAccount currentAccount;
    private final LearnClock clock;
    private final EntityManager entityManager;

    // Keep historical labels. For an unlabelled user event show the current name, but never link a deleted account.
    private static final String ENTRY = """
            select a.id, a.actionType, actor.id, actor.displayName, a.actorEmail,
                   coalesce(a.targetLabel, target.displayName), target.email,
                   case when target.deletedAt is null then target.id else null end,
                   a.reason, a.description, a.createdAt
            """;
    private static final String SOURCES = """
            from AuditLog a
            left join a.actorUser actor
            left join User target on collate(a.targetType as utf8mb4_0900_bin) = :userType and a.targetId = target.id
            """;
    private static final String NEWEST = " order by a.createdAt desc, a.id desc";

    @Transactional(readOnly = true)
    public PageResponse<AuditEntryResponse> search(AuditQueryParams filter, int page, int size) {
        return PageResponse.from(PaginationUtils.readPage(PaginationUtils.pageRequest(page, size), request -> {
            List<AuditEntryResponse> rows = entries(filter)
                    .setFirstResult(Math.toIntExact(request.getOffset()))
                    .setMaxResults(request.getPageSize()).getResultList();
            return PageableExecutionUtils.getPage(rows, request,
                    () -> filtered("select count(a) ", "", Long.class, filter).getSingleResult());
        }));
    }

    @Transactional(readOnly = true)
    public AuditEntryResponse get(Long id) {
        return entityManager.createQuery(ENTRY + SOURCES + "where a.id = :id", AuditEntryResponse.class)
                .setParameter("userType", TARGET_USER).setParameter("id", id)
                .getResultList().stream().findFirst()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Audit entry was not found."));
    }

    @Transactional(readOnly = true)
    public List<String> actionTypes() {
        return auditLogRepository.findDistinctActionTypes();
    }

    /** Account events in reverse insert order, matching the current decision even after clock corrections. */
    @Transactional(readOnly = true)
    public List<AuditEntryResponse> recentForAccount(Long userId) {
        return entityManager.createQuery(ENTRY + SOURCES + """
                        where a.targetType = :userType and a.targetId = :id order by a.id desc
                        """, AuditEntryResponse.class)
                .setParameter("userType", TARGET_USER).setParameter("id", userId)
                .setMaxResults(RECENT_ENTRY_LIMIT).getResultList();
    }

    @Transactional
    public String exportCsv(SecurityUserDetails admin, AuditQueryParams filter) {
        List<AuditEntryResponse> rows = entries(filter).setMaxResults(MAX_EXPORT_ROWS).getResultList();
        String csv = renderCsv(rows);
        // Recheck the session after rendering so we never hold the account lock while preparing a large CSV.
        auditLogService.record(currentAccount.lockForRead(admin), "AUDIT_LOG_EXPORTED", "AUDIT_LOG", null,
                "Admin exported " + rows.size() + " audit log rows as CSV.");
        return csv;
    }

    String renderCsv(List<AuditEntryResponse> rows) {
        CsvWriter csv = new CsvWriter()
                .row(List.of("Time", "Action", "Category", "Actor", "Actor email", "Target", "Target email", "Reason",
                        "Description"));
        for (AuditEntryResponse row : rows) {
            csv.row(Arrays.asList(clock.platformOffsetDateTimeOf(row.createdAt()), row.actionType(), row.category(),
                    row.actorName(), row.actorEmail(), row.targetLabel(), row.targetEmail(), row.reason(),
                    row.description()));
        }
        return csv.toString();
    }

    private TypedQuery<AuditEntryResponse> entries(AuditQueryParams filter) {
        filter.validateDates();
        return filtered(ENTRY, NEWEST, AuditEntryResponse.class, filter);
    }

    /** Literal substring searches, including underscores. Date bounds are inclusive platform days. */
    private <T> TypedQuery<T> filtered(String select, String order, Class<T> type, AuditQueryParams filter) {
        String keyword = TextUtils.lowerCaseOrNull(filter.keyword());
        String action = TextUtils.trimToNull(filter.actionType());
        return entityManager.createQuery(select + SOURCES + """
                where (:userId is null or a.actorUser.id = :userId or (a.targetType = :userType and a.targetId = :userId))
                  and (:action is null or a.actionType = :action)
                  and (:email is null or locate(:email, collate(lower(a.actorEmail) as utf8mb4_0900_bin)) > 0)
                  and (:keyword is null or locate(:event, collate(lower(a.actionType) as utf8mb4_0900_bin)) > 0
                       or locate(:keyword, collate(lower(coalesce(a.targetLabel, target.displayName)) as utf8mb4_0900_bin)) > 0
                       or locate(:keyword, collate(lower(target.email) as utf8mb4_0900_bin)) > 0
                       or locate(:keyword, collate(lower(a.actorEmail) as utf8mb4_0900_bin)) > 0
                       or locate(:keyword, collate(lower(actor.displayName) as utf8mb4_0900_bin)) > 0
                       or a.actionType in :matchedActions
                       or (a.actionType like 'ADMIN_AI_PROVIDER%' and a.targetLabel in :matchedFeatures)
                       or (:deletedAccounts = true and (actor.displayName = :deletedName or a.targetLabel = :deletedName)))
                  and (:start is null or a.createdAt >= :start)
                  and (:end is null or a.createdAt < :end)
                """ + order, type)
                .setParameter("userType", TARGET_USER)
                .setParameter("userId", filter.userId())
                .setParameter("action", action == null ? null : action.toUpperCase(Locale.ROOT))
                .setParameter("email", TextUtils.lowerCaseOrNull(filter.actor()))
                .setParameter("keyword", keyword)
                .setParameter("event", keyword == null ? null : keyword.replace(' ', '_'))
                .setParameter("matchedActions", filter.matchedActions() == null ? List.of() : filter.matchedActions())
                .setParameter("matchedFeatures", filter.matchedFeatures() == null ? List.of() : filter.matchedFeatures())
                .setParameter("deletedAccounts", Boolean.TRUE.equals(filter.matchesDeletedAccounts()))
                .setParameter("deletedName", AccountDeletionService.DELETED_NAME)
                .setParameter("start", filter.from() == null ? null : clock.startOf(filter.from()))
                .setParameter("end", filter.to() == null ? null : clock.startOf(filter.to().plusDays(1)));
    }
}
