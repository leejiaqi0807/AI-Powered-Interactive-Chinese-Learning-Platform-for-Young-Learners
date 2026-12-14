package com.example.aichinese.service.ai;

/** Why an AI feature cannot be used right now (the admin AI providers page shows it in plain words). */
public enum AiFeatureProblem {

    /** {@code AI_ENABLE_REAL_PROVIDER} is false: every feature is off, whatever is saved. */
    MASTER_SWITCH_OFF("AI provider is disabled in the current backend configuration."),

    /** An admin switched the feature off. */
    OFF("An admin switched this AI feature off on the AI providers page."),

    /** The feature uses the server configuration, which has none for it (or names an unsupported provider). */
    NOT_CONFIGURED("AI provider is not configured in the current backend configuration."),

    MISSING_KEY("AI API key is missing in the AI provider settings."),

    MISSING_MODEL("AI model name is missing in the AI provider settings."),

    INVALID_URL("AI API base URL is missing or invalid in the AI provider settings."),

    /** The saved secret cannot be decrypted, usually because JWT_SECRET changed: an admin enters it again. */
    KEY_UNREADABLE("The saved AI key cannot be decrypted (JWT_SECRET changed?). Enter it again on the AI providers page."),

    /** The handwriting check uses a provider that cannot read images. */
    NO_IMAGE_SUPPORT("Configured provider does not support image input."),

    /** The saved pronunciation or live video settings are incomplete. */
    MISSING_CREDENTIALS("The saved pronunciation or live video settings are incomplete.");

    /** The technical reason written to the admin AI usage log; never shown to learners. */
    public final String logMessage;

    AiFeatureProblem(String logMessage) {
        this.logMessage = logMessage;
    }
}
