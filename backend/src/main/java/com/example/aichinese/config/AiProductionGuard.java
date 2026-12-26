package com.example.aichinese.config;

import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * Under the prod profile, refuses an invalid or unsafe AI server configuration. The configuration itself is optional:
 * an admin can configure every AI feature at runtime on the AI providers page (whose saved base URLs meet the same
 * public-HTTPS rule), and {@code AI_ENABLE_REAL_PROVIDER=false} is a valid kill switch. What is given must be usable:
 * a supported provider, a public HTTPS base URL (required for {@code openai-compatible}, which has no endpoint of its
 * own), and with an API key a well-formed real one and a model.
 */
@Component
public final class AiProductionGuard {

    private static final String PROD_CONTEXT = "when the prod profile is active";

    public AiProductionGuard(Environment environment, AiProperties aiProperties) {
        if (!ProductionProfiles.isActive(environment)) {
            return;
        }
        String provider = aiProperties.getProvider();
        if (!AiProperties.SUPPORTED_PROVIDERS.contains(provider)) {
            throw new IllegalStateException(requiredMessage("AI_PROVIDER", "is not supported"));
        }
        // A malformed key would otherwise read as "no key" and start with every server-default feature unavailable.
        if (aiProperties.hasInvalidExplicitApiKey()) {
            throw new IllegalStateException(
                    requiredMessage("AI_API_KEY", "must contain only printable characters without spaces"));
        }
        String apiKey = aiProperties.getApiKey();
        String baseUrl = aiProperties.getApiBaseUrl();
        if (baseUrl == null) {
            // Only openai-compatible has no endpoint of its own; without a key nothing is sent anywhere.
            if (apiKey != null) {
                throw new IllegalStateException(requiredMessage("AI_API_BASE_URL",
                        "must be configured for AI_PROVIDER=" + provider + " with AI_API_KEY"));
            }
        } else {
            HttpUrlValidation.requirePublicHttpsUrl(baseUrl, "AI_API_BASE_URL", PROD_CONTEXT);
            // AiAvailabilityService offers no feature with any other URL, which would leave the server default unusable.
            if (aiProperties.normalizedApiBaseUrl() == null) {
                throw new IllegalStateException(
                        requiredMessage("AI_API_BASE_URL", "must not contain a query or fragment"));
            }
        }
        if (apiKey == null) {
            // No server default: the admin AI providers page configures the features.
            return;
        }
        if (ProductionProfiles.isPlaceholder(apiKey)) {
            throw new IllegalStateException(requiredMessage("AI_API_KEY", "must not use a placeholder value"));
        }
        if (!StringUtils.hasText(aiProperties.getModelName())) {
            throw new IllegalStateException(requiredMessage("AI_MODEL_NAME", "must be configured with AI_API_KEY"));
        }
    }

    private static String requiredMessage(String property, String requirement) {
        return property + " " + requirement + " " + PROD_CONTEXT + ".";
    }
}
