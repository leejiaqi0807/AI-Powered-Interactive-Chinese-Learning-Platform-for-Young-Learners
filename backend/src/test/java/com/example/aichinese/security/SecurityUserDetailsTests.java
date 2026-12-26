package com.example.aichinese.security;

import static com.example.aichinese.support.TestPrincipals.userWithRoles;
import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;

class SecurityUserDetailsTests {

    @Test
    void grantsTheAuthorityOfEachRoleAdminFirstAndGivesNoPassword() {
        User user = userWithRoles(1L, RoleName.STUDENT, RoleName.ADMIN);
        user.setPasswordHash("hashed-password");

        SecurityUserDetails details = new SecurityUserDetails(user, true, "browser");

        assertThat(details.getPassword()).isNull();
        assertThat(details.hasRole(RoleName.ADMIN)).isTrue();
        assertThat(details.hasRole(RoleName.STUDENT)).isTrue();
        assertThat(details.getAuthorities())
                .extracting(authority -> authority.getAuthority())
                .containsExactly("ROLE_ADMIN", "ROLE_STUDENT");
    }

    @Test
    void transientSecurityUserDetailsDoNotCompareEqual() {
        User unsaved = userWithRoles(null);
        unsaved.setEmail("same@example.com");
        SecurityUserDetails first = new SecurityUserDetails(unsaved, true, "browser");
        SecurityUserDetails second = new SecurityUserDetails(unsaved, true, "browser");

        assertThat(first).isNotEqualTo(second);
        assertThat(first).isEqualTo(first);
    }
}
