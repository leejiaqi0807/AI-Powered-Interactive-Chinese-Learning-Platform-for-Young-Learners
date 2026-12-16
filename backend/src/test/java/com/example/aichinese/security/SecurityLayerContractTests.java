package com.example.aichinese.security;

import static com.example.aichinese.support.TestPrincipals.userWithRoles;
import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;

class SecurityLayerContractTests {

    private static final long USER_ID = 1L;
    private static final String ADMIN_EMAIL = "admin@example.com";
    private static final String SAME_EMAIL = "same@example.com";
    private static final String ADMIN_AUTHORITY = "ROLE_ADMIN";
    private static final String STUDENT_AUTHORITY = "ROLE_STUDENT";

    @Test
    void securityUserDetailsListsRolesByName() {
        User user = user(USER_ID, ADMIN_EMAIL, RoleName.STUDENT, RoleName.ADMIN);

        SecurityUserDetails details = new SecurityUserDetails(user, true, "browser");

        assertThat(details.getPassword()).isNull();
        assertThat(details.hasRole(RoleName.ADMIN)).isTrue();
        assertThat(details.hasRole(RoleName.STUDENT)).isTrue();
        assertThat(details.getAuthorities())
                .extracting(authority -> authority.getAuthority())
                .containsExactly(ADMIN_AUTHORITY, STUDENT_AUTHORITY);
    }

    @Test
    void transientSecurityUserDetailsDoNotCompareEqual() {
        SecurityUserDetails first = new SecurityUserDetails(user(null, SAME_EMAIL), true, "browser");
        SecurityUserDetails second = new SecurityUserDetails(user(null, SAME_EMAIL), true, "browser");

        assertThat(first).isNotEqualTo(second);
        assertThat(first).isEqualTo(first);
    }

    private static User user(Long id, String email, RoleName... roles) {
        User user = userWithRoles(id, roles);
        user.setEmail(email);
        user.setPasswordHash("hashed-password");
        user.setActive(true);
        return user;
    }
}
