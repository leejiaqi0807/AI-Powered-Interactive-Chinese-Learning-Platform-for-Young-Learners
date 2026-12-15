package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.account.NavCountsResponse;
import com.example.aichinese.entity.Role;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.LearningMistakeRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.navigation.NavCountService;
import com.example.aichinese.service.navigation.NavCountService.AdminQueueCounts;

import jakarta.persistence.EntityManager;
import jakarta.persistence.TypedQuery;

/** Each role sees only its own sidebar badges. */
class NavCountServiceTests {

    private static final Long USER_ID = 5L;
    private final LearningMistakeRepository mistakeRepository = mock(LearningMistakeRepository.class);
    private final EntityManager entityManager = mock(EntityManager.class);
    private final NavCountService service = new NavCountService(mistakeRepository, entityManager);

    private void pendingQueues() {
        TypedQuery<AdminQueueCounts> query = mock();
        when(entityManager.createQuery(anyString(), eq(AdminQueueCounts.class))).thenReturn(query);
        when(query.getSingleResult()).thenReturn(new AdminQueueCounts(1L, 4L));
    }

    @Test
    void adminsSeeTheAiReportsAndSupportRequestsWaitingForThem() {
        pendingQueues();

        assertThat(service.countsFor(user(RoleName.ADMIN))).isEqualTo(new NavCountsResponse(null, 1L, 4L));
        // The admins' daily summary e-mail reports the same numbers as these badges.
        assertThat(service.adminQueueCounts()).isEqualTo(new AdminQueueCounts(1L, 4L));
    }

    @Test
    void learnersSeeTheirMistakesOnly() {
        when(mistakeRepository.countByStudentUserIdAndClearedAtIsNull(USER_ID)).thenReturn(6L);

        assertThat(service.countsFor(user(RoleName.STUDENT))).isEqualTo(new NavCountsResponse(6L, null, null));
        verifyNoInteractions(entityManager);
    }

    @Test
    void anAccountWithBothRolesGetsBadgesForBothWorkspaces() {
        when(mistakeRepository.countByStudentUserIdAndClearedAtIsNull(USER_ID)).thenReturn(6L);
        pendingQueues();

        assertThat(service.countsFor(user(RoleName.ADMIN, RoleName.STUDENT)))
                .isEqualTo(new NavCountsResponse(6L, 1L, 4L));
    }

    private static SecurityUserDetails user(RoleName... roles) {
        User user = new User();
        user.setId(USER_ID);
        user.setEmail("someone@example.com");
        user.setPasswordHash("hash");
        user.setDisplayName("Someone");
        for (RoleName name : roles) {
            Role role = new Role();
            role.setName(name);
            user.getRoles().add(role);
        }
        return new SecurityUserDetails(user).withSession(true, "session-1");
    }
}
