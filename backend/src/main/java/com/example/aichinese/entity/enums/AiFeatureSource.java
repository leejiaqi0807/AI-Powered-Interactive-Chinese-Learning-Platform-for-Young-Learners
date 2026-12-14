package com.example.aichinese.entity.enums;

/** Where an {@link AiFeature}'s settings come from. A feature never saved uses {@link #DEFAULT}. */
public enum AiFeatureSource {

    /** The settings saved for the feature on the admin AI providers page. */
    CUSTOM,

    /** The server configuration (application.yml and environment variables). */
    DEFAULT,

    /** The feature is switched off: learners see the normal "AI unavailable" state. */
    OFF
}
