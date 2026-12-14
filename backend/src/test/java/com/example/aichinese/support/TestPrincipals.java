package com.example.aichinese.support;

import com.example.aichinese.entity.User;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.RefreshTokenService;

/**
 * Request principals for direct service calls, built as the JWT filter builds them: every access token names its
 * browser session, which the services check.
 */
public final class TestPrincipals {

    private TestPrincipals() {
    }

    /** The account signed in on a new browser session ("Keep me signed in"). */
    public static SecurityUserDetails signedIn(RefreshTokenService sessions, User account) {
        return new SecurityUserDetails(account).withSession(true, sessions.issue(account, true).sessionId());
    }
}
