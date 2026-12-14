package com.example.aichinese.entity.enums;

/**
 * The AI features an admin configures on the AI providers page: each one uses the server configuration, its own saved
 * provider settings, or nothing ({@link AiFeatureSource}). Usage logs, reports and the quota keep {@link AiFeatureKey};
 * {@link #of(AiFeatureKey, boolean)} maps a request to the feature whose settings it uses.
 */
public enum AiFeature {

    /** Ask SparkBot. */
    CHAT_TUTOR(Kind.TEXT),

    /** Talk with Xiaomei: text replies and the end-of-chat summary. */
    XIAOMEI_CONVERSATION(Kind.TEXT),

    QUIZ_GENERATOR(Kind.TEXT),

    STORY_GENERATOR(Kind.TEXT),

    /** A learning plan SparkBot helps to write. */
    LEARNING_PLAN(Kind.TEXT),

    /** The AI-assisted quiz draft of the admin lesson editor. */
    QUIZ_DRAFT(Kind.TEXT),

    /** The handwriting photo check: a text provider that reads images. */
    HANDWRITING_CHECK(Kind.IMAGE),

    /** Tencent SOE pronunciation assessment of a recording. */
    PRONUNCIATION_CHECK(Kind.SPEECH),

    /** The Tavus live video call in Talk with Xiaomei (a public embed deployment, called by the browser). */
    LIVE_VIDEO(Kind.VIDEO);

    /** What a feature's settings look like. */
    public enum Kind {
        /** A text provider: provider, API base URL, model, effort and API key. */
        TEXT,
        /** A text provider that reads images (OpenAI or Anthropic). */
        IMAGE,
        /** Tencent SOE credentials: SecretId, SecretKey and AppID. */
        SPEECH,
        /** A Tavus Embed deployment id. */
        VIDEO;

        /** TEXT and IMAGE: the settings of a provider called through the text provider clients. */
        public boolean textProvider() {
            return this == TEXT || this == IMAGE;
        }
    }

    private final Kind kind;

    AiFeature(Kind kind) {
        this.kind = kind;
    }

    public Kind kind() {
        return kind;
    }

    /**
     * The feature whose settings a request of {@code key} uses: a practice check with an image is the handwriting
     * check, one without (a recording) the pronunciation check; HINT never calls a provider and has none.
     */
    public static AiFeature of(AiFeatureKey key, boolean withImage) {
        return switch (key) {
            case CHAT_TUTOR -> CHAT_TUTOR;
            case XIAOMEI_CONVERSATION -> XIAOMEI_CONVERSATION;
            case QUIZ_GENERATOR -> QUIZ_GENERATOR;
            case STORY_GENERATOR -> STORY_GENERATOR;
            case LEARNING_PLAN -> LEARNING_PLAN;
            case QUIZ_DRAFT -> QUIZ_DRAFT;
            case PRACTICE_CHECK -> withImage ? HANDWRITING_CHECK : PRONUNCIATION_CHECK;
            case HINT -> throw new IllegalArgumentException("Hints never call an AI provider.");
        };
    }
}
