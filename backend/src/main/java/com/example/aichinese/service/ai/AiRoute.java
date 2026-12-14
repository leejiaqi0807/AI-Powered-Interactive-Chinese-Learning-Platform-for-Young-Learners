package com.example.aichinese.service.ai;

import com.example.aichinese.entity.enums.AiFeature;

/**
 * The effective settings of one AI feature for one request ({@link AiAvailabilityService#resolve}): why the feature is
 * unavailable ({@code problem}, null when it can be used), the provider and model for the usage log and the admin page,
 * and what the call needs: {@code text} for TEXT and IMAGE features, {@code speech} for the pronunciation check,
 * {@code deploymentId} for live video. The call settings are null unless the feature is available.
 */
public record AiRoute(
        AiFeature feature,
        AiFeatureProblem problem,
        String provider,
        String model,
        AiTextTarget text,
        TencentPronunciationClient.Credentials speech,
        String deploymentId) {

    public boolean available() {
        return problem == null;
    }

    static AiRoute unavailable(AiFeature feature, AiFeatureProblem problem, String provider, String model) {
        return new AiRoute(feature, problem, provider, model, null, null, null);
    }

    /** The technical reason for the usage log, null when available. */
    public String unavailableReason() {
        return problem == null ? null : problem.logMessage;
    }

    @Override
    public String toString() {
        return "AiRoute[feature=" + feature + ", problem=" + problem + ", provider=" + provider + ", model=" + model
                + "]";
    }
}
