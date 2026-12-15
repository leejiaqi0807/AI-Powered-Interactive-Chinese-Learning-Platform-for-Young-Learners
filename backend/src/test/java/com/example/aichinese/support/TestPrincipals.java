package com.example.aichinese.support;

import java.util.LinkedHashSet;

import com.example.aichinese.config.seed.DemoPersonas;
import com.example.aichinese.entity.Role;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.RefreshTokenService;

/**
 * Request principals for direct service calls, built as the JWT filter builds them: every access token names its
 * browser session, which the services check.
 */
public final class TestPrincipals {

    private TestPrincipals() {
    }

    /** An in-memory account for unit tests. No database session is issued. */
    public static User userWithRoles(Long id, RoleName... roles) {
        User user = new User();
        user.setId(id);
        // Preserve the input order so tests can verify that production orders the roles itself.
        user.setRoles(new LinkedHashSet<>());
        for (RoleName name : roles) {
            Role role = new Role();
            role.setName(name);
            user.getRoles().add(role);
        }
        return user;
    }

    /** The account signed in on a new browser session ("Keep me signed in"). */
    public static SecurityUserDetails signedIn(RefreshTokenService sessions, User account) {
        return new SecurityUserDetails(account).withSession(true, sessions.issue(account, true).sessionId());
    }

    /** A seeded demo persona signed in on a new browser session. */
    public static SecurityUserDetails signedIn(RefreshTokenService sessions, UserRepository users,
            DemoPersonas.Persona persona) {
        return signedIn(sessions, users.findByEmailWithRoles(persona.email()).orElseThrow());
    }
}
