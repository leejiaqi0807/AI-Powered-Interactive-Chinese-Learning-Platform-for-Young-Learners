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
    private final boolean enabled;
    private final long sessionVersion;
    private final List<GrantedAuthority> authorities;
    private final boolean persistentSession;
    /** The sign-in shared by all access tokens in this browser's rotation chain. */
    private final String sessionId;

    public SecurityUserDetails(User user, boolean persistentSession, String sessionId) {
        this.userId = user.getId();
        this.username = user.getEmail();
        this.enabled = AccountGuards.isAvailable(user);
        this.sessionVersion = user.getSessionVersion();
        this.authorities = user.orderedRoleNames()
                .<GrantedAuthority>map(roleName -> new SimpleGrantedAuthority(roleName.authority()))
                .toList();
        this.persistentSession = persistentSession;
        this.sessionId = Objects.requireNonNull(sessionId, "sessionId");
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
        return "SecurityUserDetails[id=" + userId + ", active=" + enabled + "]";
    }
}
