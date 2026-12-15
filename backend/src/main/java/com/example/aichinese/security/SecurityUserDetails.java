package com.example.aichinese.security;

import java.util.List;
import java.util.Objects;

import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.service.account.AccountGuards;

import lombok.Getter;

@Getter
public final class SecurityUserDetails implements UserDetails {

    private static final long serialVersionUID = 1L;

    private final Long userId;
    private final String username;
    @Getter(lombok.AccessLevel.NONE)
    private final boolean active;
    private final long sessionVersion;
    private final List<GrantedAuthority> authorities;
    private final boolean persistentSession;
    /**
     * The browser session (sign-in) of the request's access token, which always names one. Null only on the account as
     * {@link CustomUserDetailsService} loads it, before the JWT filter attaches the token's session ({@link #withSession});
     * every request principal has one.
     */
    private final String sessionId;

    public SecurityUserDetails(User user) {
        this.userId = user.getId();
        this.username = user.getEmail();
        this.active = AccountGuards.isAvailable(user);
        this.sessionVersion = user.getSessionVersion();
        this.authorities = user.orderedRoleNames()
                .<GrantedAuthority>map(roleName -> new SimpleGrantedAuthority(roleName.authority()))
                .toList();
        this.persistentSession = true;
        this.sessionId = null;
    }

    private SecurityUserDetails(SecurityUserDetails source, boolean persistentSession, String sessionId) {
        this.userId = source.userId;
        this.username = source.username;
        this.active = source.active;
        this.sessionVersion = source.sessionVersion;
        this.authorities = source.authorities;
        this.persistentSession = persistentSession;
        this.sessionId = sessionId;
    }

    /**
     * The same account, signed in by a request whose access token carries this "Keep me signed in" choice and names this
     * browser session.
     */
    public SecurityUserDetails withSession(boolean persistent, String sessionId) {
        return new SecurityUserDetails(this, persistent, Objects.requireNonNull(sessionId, "sessionId"));
    }

    public boolean hasRole(RoleName role) {
        String authority = role.authority();
        return authorities.stream().anyMatch(granted -> authority.equals(granted.getAuthority()));
    }

    @Override
    public String getPassword() {
        return null;
    }

    @Override
    public boolean isEnabled() {
        return active;
    }

    @Override
    public boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof SecurityUserDetails that)) {
            return false;
        }
        return userId != null && userId.equals(that.userId);
    }

    @Override
    public int hashCode() {
        return Objects.hashCode(userId);
    }

    @Override
    public String toString() {
        return "SecurityUserDetails[id=" + userId + ", active=" + active + "]";
    }
}
