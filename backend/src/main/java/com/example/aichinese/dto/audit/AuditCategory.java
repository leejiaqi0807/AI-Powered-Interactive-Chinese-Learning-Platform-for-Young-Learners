package com.example.aichinese.dto.audit;

/**
 * The area an audit action belongs to, derived from the prefix of its action type; an action no prefix covers is SYSTEM.
 */
public enum AuditCategory {

    ACCOUNT("ADMIN_USER", "ADMIN_INVITE", "PASSWORD_", "LOGIN", "LOGOUT", "PROFILE_", "ACCOUNT_", "EMAIL_"),
    CONTENT("ADMIN_CLASS_", "ADMIN_LESSON_", "LEARN_", "LEVEL_CHECK_", "PRACTICE_SET_"),
    AI("AI_", "ADMIN_AI_", "ADMIN_PLATFORM_SETTINGS"),
    SUPPORT("SUPPORT_"),
    SYSTEM;

    private static final AuditCategory[] CATEGORIES = values();
    private final String[] actionPrefixes;

    AuditCategory(String... actionPrefixes) {
        this.actionPrefixes = actionPrefixes;
    }

    public static AuditCategory of(String action) {
        if (action == null) {
            return SYSTEM;
        }
        for (AuditCategory category : CATEGORIES) {
            for (String prefix : category.actionPrefixes) {
                if (action.startsWith(prefix)) {
                    return category;
                }
            }
        }
        return SYSTEM;
    }
}
