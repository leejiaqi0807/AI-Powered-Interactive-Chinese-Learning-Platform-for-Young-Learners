package com.example.aichinese.dto.ai;

import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.util.TextUtils.lowerCaseOrNull;
import static com.example.aichinese.util.TextUtils.trimToNull;

import java.time.LocalDateTime;
import java.util.List;

import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;
import com.fasterxml.jackson.annotation.JsonInclude;

import io.swagger.v3.oas.annotations.media.Schema;

/**
 * The admin AI providers page ({@code /api/v1/admin/ai/providers}): which provider, key and model each AI feature
 * uses. Secrets are never returned: only whether one is saved and a hint ({@code …} and its last four characters).
 */
public final class AdminAiProvidersDto {

    private AdminAiProvidersDto() {
    }

    /**
     * Every feature once, in {@link AiFeature} order. Only a bulk copy includes the number of recipients
     * actually changed in this transaction, including zero when all changes were already present or skipped.
     */
    public record Response(boolean masterSwitchOn, ServerDefaults serverDefaults, List<Feature> features,
            @JsonInclude(JsonInclude.Include.NON_NULL) Integer copiedFeatureCount) {
    }

    public record ServerDefaults(TextDefaults text, Configured speech, Configured video) {
    }

    /** The server configuration's text provider: whether it is complete, and whether it can read images. */
    public record TextDefaults(boolean configured, String provider, String model, boolean imageCapable) {
    }

    public record Configured(boolean configured) {
    }

    /**
     * One feature: its saved values (kept while the source is DEFAULT or OFF), its revision (0 when never saved) and
     * its effective status. {@code secretUnreadable}: a secret is saved but can no longer be decrypted, whatever the
     * source is now. TEXT and IMAGE use provider, apiBaseUrl, modelName, effort and the API key; SPEECH
     * secretId, appId and the SecretKey; VIDEO deploymentId.
     */
    public record Feature(
            AiFeature feature,
            AiFeature.Kind kind,
            AiFeatureSource source,
            long revision,
            String provider,
            String apiBaseUrl,
            String modelName,
            String effort,
            boolean apiKeySet,
            String apiKeyHint,
            String secretId,
            String appId,
            boolean secretKeySet,
            String secretKeyHint,
            String deploymentId,
            boolean secretUnreadable,
            Status status,
            LocalDateTime updatedAt,
            String updatedBy) {

        @Override
        public String toString() {
            return "Feature[feature=" + feature + ", source=" + source + ", revision=" + revision
                    + ", provider=" + provider + ", status=" + status + "]";
        }
    }

    /**
     * Whether the feature can be used now, with what, and otherwise why not: {@code problem} is null or one of
     * MASTER_SWITCH_OFF, OFF, NOT_CONFIGURED, MISSING_KEY, MISSING_MODEL, INVALID_URL, KEY_UNREADABLE,
     * NO_IMAGE_SUPPORT or MISSING_CREDENTIALS ({@code AiFeatureProblem}).
     */
    public record Status(boolean available, String provider, String model, String problem) {
    }

    /**
     * A feature's new settings. {@code apiKey} and {@code secretKey}: null or blank keeps the saved secret, anything
     * else replaces it. Fields of another kind of feature must be null. DEFAULT and OFF keep the saved values.
     */
    public record UpdateRequest(
            AiFeatureSource source,
            String provider,
            String apiBaseUrl,
            String modelName,
            String effort,
            @Schema(format = "password", accessMode = Schema.AccessMode.WRITE_ONLY) String apiKey,
            String secretId,
            @Schema(format = "password", accessMode = Schema.AccessMode.WRITE_ONLY) String secretKey,
            String appId,
            String deploymentId) {

        public UpdateRequest {
            provider = lowerCaseOrNull(provider);
            apiBaseUrl = trimToNull(apiBaseUrl);
            modelName = trimToNull(modelName);
            effort = lowerCaseOrNull(effort);
            apiKey = trimToNull(apiKey);
            secretId = trimToNull(secretId);
            secretKey = trimToNull(secretKey);
            appId = trimToNull(appId);
            deploymentId = trimToNull(deploymentId);
        }

        @Override
        public String toString() {
            return "UpdateRequest[source=" + source
                    + ", apiKey=" + redactValue(apiKey) + ", secretKey=" + redactValue(secretKey) + "]";
        }
    }

    /**
     * The outcome of "Test connection". {@code message} is one fixed English sentence (translated by the page);
     * {@code detail} is the technical summary when the provider gave no usable answer (such as "Provider answered with HTTP
     * 401."), shown untranslated, otherwise null. Never a secret or the provider's own words.
     */
    public record TestResponse(boolean ok, String message, String detail) {
    }
}
