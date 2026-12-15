package com.example.aichinese.service.navigation;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.account.NavCountsResponse;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.LearningMistakeRepository;
import com.example.aichinese.security.SecurityUserDetails;

import jakarta.persistence.EntityManager;

import lombok.RequiredArgsConstructor;

/**
 * Sidebar badge counts of the signed-in user, per the frontend's {@code RoleNavItem.countKey}. Admins see what waits for
 * them (AI reports to review, open support requests); learners their mistakes waiting for review.
 */
@Service
@RequiredArgsConstructor
public class NavCountService {

    private final LearningMistakeRepository mistakeRepository;
    private final EntityManager entityManager;

    @Transactional(readOnly = true)
    public NavCountsResponse countsFor(SecurityUserDetails currentUser) {
        Long mistakes = currentUser.hasRole(RoleName.STUDENT)
                ? mistakeRepository.countByStudentUserIdAndClearedAtIsNull(currentUser.getUserId()) : null;
        if (!currentUser.hasRole(RoleName.ADMIN)) {
            return new NavCountsResponse(mistakes, null, null);
        }
        AdminQueueCounts queues = adminQueueCounts();
        return new NavCountsResponse(mistakes, queues.aiReports(), queues.supportOpen());
    }

    /**
     * The queues of the admin badges: AI reports waiting for review (AI) and support requests waiting for support
     * (Support). The admins' daily summary e-mail reports these same numbers.
     */
    @Transactional(readOnly = true)
    public AdminQueueCounts adminQueueCounts() {
        return entityManager.createQuery("""
                select (select count(r) from AiResponseReport r where r.status = PENDING_REVIEW),
                       (select count(s) from SupportRequest s where s.status = OPEN)
                """, AdminQueueCounts.class).getSingleResult();
    }

    public record AdminQueueCounts(Long aiReports, Long supportOpen) {
    }
}
