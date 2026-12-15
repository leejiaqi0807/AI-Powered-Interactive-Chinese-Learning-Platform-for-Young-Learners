package com.example.aichinese.entity;

import static com.example.aichinese.support.TestPrincipals.userWithRoles;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.enums.RoleName;

/** An account's role, and a clear failure for an account that has none. */
class UserRolesTests {

    @Test
    void anAccountWithARoleHasIt() {
        User user = userWithRoles(7L, RoleName.STUDENT);

        assertThat(user.requirePrimaryRole()).isEqualTo(RoleName.STUDENT);
    }

    @Test
    void anAccountWithBothRolesUsesTheSamePrimaryRoleAsTheSignInResponse() {
        User user = userWithRoles(7L, RoleName.STUDENT, RoleName.ADMIN);

        assertThat(user.orderedRoleNames()).containsExactly(RoleName.ADMIN, RoleName.STUDENT);
        assertThat(user.requirePrimaryRole()).isEqualTo(RoleName.ADMIN);
    }

    @Test
    void anAccountWithoutARoleFailsWithAClearMessage() {
        User user = userWithRoles(7L);

        assertThatThrownBy(user::requirePrimaryRole)
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("Account 7 has no role.");
    }
}
