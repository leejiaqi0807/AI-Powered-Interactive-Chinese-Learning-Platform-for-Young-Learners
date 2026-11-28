package com.example.aichinese.repository;

import java.util.ArrayList;
import java.util.List;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.query.QueryUtils;

import com.example.aichinese.dto.ai.AdminAiUsageLogResponse;
import com.example.aichinese.entity.AiUsageLog;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.util.PaginationUtils;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.TypedQuery;
import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.CriteriaQuery;
import jakarta.persistence.criteria.Join;
import jakarta.persistence.criteria.JoinType;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;

/**
 * Dynamic criteria queries for AI usage logs so absent filters are omitted from SQL instead of using
 * {@code (:param is null or col = :param)}, letting MySQL pick selective indexes.
 */
class AiUsageLogRepositoryImpl implements AiUsageLogRepositoryCustom {

    @PersistenceContext
    private EntityManager entityManager;

    @Override
    public Page<AdminAiUsageLogResponse> findAdminPage(
            AiFeatureKey feature, AiRequestStatus status, String role, Pageable page) {
        long total = countMatching(feature, status, role);
        if (total == 0 || (page.isPaged() && page.getOffset() >= total)) {
            return new PageImpl<>(List.of(), page, total);
        }
        List<AdminAiUsageLogResponse> rows = selectRows(feature, status, role, page);
        return new PageImpl<>(rows, page, total);
    }

    @Override
    public List<AdminAiUsageLogResponse> findExportRows(
            AiFeatureKey feature, AiRequestStatus status, String role, Pageable limit) {
        return selectRows(feature, status, role, limit);
    }

    private long countMatching(AiFeatureKey feature, AiRequestStatus status, String role) {
        CriteriaBuilder cb = entityManager.getCriteriaBuilder();
        CriteriaQuery<Long> query = cb.createQuery(Long.class);
        Root<AiUsageLog> root = query.from(AiUsageLog.class);
        query.select(cb.count(root)).where(predicates(cb, root, feature, status, role));
        return entityManager.createQuery(query).getSingleResult();
    }

    private List<AdminAiUsageLogResponse> selectRows(
            AiFeatureKey feature, AiRequestStatus status, String role, Pageable pageable) {
        CriteriaBuilder cb = entityManager.getCriteriaBuilder();
        CriteriaQuery<AdminAiUsageLogResponse> query = cb.createQuery(AdminAiUsageLogResponse.class);
        Root<AiUsageLog> root = query.from(AiUsageLog.class);
        Join<AiUsageLog, User> user = root.join("user", JoinType.LEFT);
        query.select(cb.construct(
                AdminAiUsageLogResponse.class,
                root.get("id"),
                cb.coalesce(user.get("displayName"), ""),
                root.get("userRole"),
                root.get("featureKey"),
                root.get("status"),
                root.get("errorSummary"),
                root.get("createdAt")));
        query.where(predicates(cb, root, feature, status, role));
        query.orderBy(QueryUtils.toOrders(pageable.getSortOr(PaginationUtils.NEWEST_FIRST), root, cb));
        TypedQuery<AdminAiUsageLogResponse> typed = entityManager.createQuery(query);
        if (pageable.isPaged()) {
            typed.setFirstResult((int) pageable.getOffset());
            typed.setMaxResults(pageable.getPageSize());
        }
        return typed.getResultList();
    }

    private static Predicate[] predicates(
            CriteriaBuilder cb, Root<AiUsageLog> root, AiFeatureKey feature, AiRequestStatus status, String role) {
        List<Predicate> list = new ArrayList<>(3);
        if (feature != null) {
            list.add(cb.equal(root.get("featureKey"), feature));
        }
        if (status != null) {
            list.add(cb.equal(root.get("status"), status));
        }
        if (role != null) {
            list.add(cb.equal(root.get("userRole"), role));
        }
        return list.toArray(Predicate[]::new);
    }
}
