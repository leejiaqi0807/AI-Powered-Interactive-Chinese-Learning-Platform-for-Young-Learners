package com.example.aichinese.service.ai;

import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.config.ProductionProfiles;
import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;
import com.example.aichinese.repository.AiFeatureConfigRepository;
import com.example.aichinese.util.NetworkAddresses;

/**
 * The effective AI settings of each feature ({@link AiRoute}), read from the database on every request so every
 * backend instance agrees as soon as an admin saves: {@link AiFeatureSource#DEFAULT} (or no saved row) uses the server
 * configuration exactly as before, {@link AiFeatureSource#CUSTOM} the settings saved on the admin AI providers page
 * (secret decrypted), {@link AiFeatureSource#OFF} nothing. {@code AI_ENABLE_REAL_PROVIDER=false} makes every feature
 * unavailable whatever is saved.
 */
@Service
public class AiAvailabilityService {

    public static final String FRIENDLY_UNAVAILABLE_MESSAGE =
            "AI tutor is currently unavailable. Please try again later.";

    /** The provider name of the live video feature (Tavus Embed, called by the browser). */
    public static final String VIDEO_PROVIDER = "tavus";

    /** Resolves a host name to its addresses; production uses the JVM's (cached) resolver, tests their own. */
    @FunctionalInterface
    public interface HostResolver {
        InetAddress[] resolve(String host) throws UnknownHostException;
    }

    private final AiProperties aiProperties;
    private final AiFeatureConfigRepository configs;
    private final AiCredentialCipher cipher;
    private final boolean production;
    private final HostResolver hostResolver;

    @Autowired
    public AiAvailabilityService(AiProperties aiProperties, AiFeatureConfigRepository configs, AiCredentialCipher cipher,
            Environment environment) {
        this(aiProperties, configs, cipher, environment, InetAddress::getAllByName);
    }

    AiAvailabilityService(AiProperties aiProperties, AiFeatureConfigRepository configs, AiCredentialCipher cipher,
            Environment environment, HostResolver hostResolver) {
        this.aiProperties = aiProperties;
        this.configs = configs;
        this.cipher = cipher;
        this.production = ProductionProfiles.isActive(environment);
        this.hostResolver = hostResolver;
    }

    /** The server's defaults for the admin AI providers page, whatever the master switch says. */
    public record ServerDefaults(
            boolean textConfigured, String textProvider, String textModel, boolean imageCapable,
            boolean speechConfigured, boolean videoConfigured) {
    }

    public boolean masterSwitchOn() {
        return aiProperties.isEnableRealProvider();
    }

    /**
     * Whether a saved (CUSTOM) base URL may receive the feature's key. Always outside the prod profile; under it only
     * HTTPS to a public host whose name resolves to public addresses only, so an admin cannot point a key (or "Test
     * connection") at an internal service through a DNS name. The JVM's DNS cache keeps the lookup cheap. A name that
     * does not resolve is left to the request, which then cannot connect either.
     */
    public boolean customUrlAllowed(String baseUrl) {
        if (!production) {
            return true;
        }
        if (!AiProperties.isPublicHttpsUrl(baseUrl)) {
            return false;
        }
        String host = NetworkAddresses.normalizeHost(URI.create(baseUrl).getHost());
        if (NetworkAddresses.parseLiteral(host) != null) {
            // An address literal: isPublicHttpsUrl has checked it.
            return true;
        }
        try {
            for (InetAddress address : hostResolver.resolve(host)) {
                if (NetworkAddresses.isNonPublicAddress(address)) {
                    return false;
                }
            }
            return true;
        } catch (UnknownHostException unresolved) {
            return true;
        }
    }

    /** One feature's settings for one request: a primary-key lookup. */
    public AiRoute resolve(AiFeature feature) {
        return route(feature, configs.findById(feature).orElse(null));
    }

    /** Every feature's settings, in enum order. */
    public Map<AiFeature, AiRoute> resolveAll() {
        return routes(configs.findAll());
    }

    /** Whether at least one text or image feature can reach its provider now (the public health check). */
    public boolean anyTextFeatureAvailable() {
        if (!masterSwitchOn()) {
            return false;
        }
        return resolveAll().values().stream()
                .anyMatch(route -> route.feature().kind().textProvider() && route.available());
    }

    public Map<AiFeature, AiRoute> routes(List<AiFeatureConfig> rows) {
        Map<AiFeature, AiFeatureConfig> saved = rows.stream()
                .collect(Collectors.toMap(AiFeatureConfig::getFeature, Function.identity()));
        Map<AiFeature, AiRoute> routes = new EnumMap<>(AiFeature.class);
        for (AiFeature feature : AiFeature.values()) {
            routes.put(feature, route(feature, saved.get(feature)));
        }
        return routes;
    }

    /** {@code saved} is the feature's row, or null when it was never saved. */
    public AiRoute route(AiFeature feature, AiFeatureConfig saved) {
        AiFeatureSource source = saved == null ? AiFeatureSource.DEFAULT : saved.getSource();
        AiRoute route = switch (source) {
            case OFF -> AiRoute.unavailable(feature, AiFeatureProblem.OFF, null, null);
            case DEFAULT -> serverRoute(feature);
            case CUSTOM -> customRoute(feature, saved);
        };
        if (!aiProperties.isEnableRealProvider()) {
            return AiRoute.unavailable(feature, AiFeatureProblem.MASTER_SWITCH_OFF, route.provider(), route.model());
        }
        return route;
    }

    public ServerDefaults serverDefaults() {
        String provider = aiProperties.normalizedProvider();
        String videoId = aiProperties.getLiveVideo().getDeploymentId();
        return new ServerDefaults(
                serverRoute(AiFeature.CHAT_TUTOR).available(),
                provider,
                aiProperties.getModelName(),
                AiProperties.IMAGE_PROVIDERS.contains(provider),
                aiProperties.getPronunciation().configured(),
                videoId != null);
    }

    private AiRoute serverRoute(AiFeature feature) {
        return switch (feature.kind()) {
            // The server configuration is the operator's: its URL was checked at startup (AiProductionGuard).
            case TEXT, IMAGE -> textRoute(feature, AiFeatureSource.DEFAULT, aiProperties.normalizedProvider(),
                    aiProperties.getApiBaseUrl(), aiProperties.getApiKey(), false, aiProperties.getModelName(),
                    aiProperties.getEffort(), url -> true);
            case SPEECH -> {
                AiProperties.Pronunciation speech = aiProperties.getPronunciation();
                yield speech.configured()
                        ? speechRoute(feature, new TencentPronunciationClient.Credentials(
                                speech.getSecretId(), speech.getSecretKey(), speech.getSoeAppId()))
                        : AiRoute.unavailable(feature, AiFeatureProblem.NOT_CONFIGURED,
                                TencentPronunciationClient.PROVIDER, null);
            }
            case VIDEO -> videoRoute(feature, aiProperties.getLiveVideo().getDeploymentId(),
                    AiFeatureProblem.NOT_CONFIGURED);
        };
    }

    private AiRoute customRoute(AiFeature feature, AiFeatureConfig saved) {
        String secret = cipher.decrypt(saved.getSecretCiphertext());
        boolean unreadable = saved.getSecretCiphertext() != null && secret == null;
        return switch (feature.kind()) {
            case TEXT, IMAGE -> {
                String provider = saved.getProvider();
                String model = saved.getModelName() != null ? saved.getModelName() : AiProperties.defaultModel(provider);
                yield textRoute(feature, AiFeatureSource.CUSTOM, provider, customBaseUrl(provider, saved.getApiBaseUrl()),
                        secret, unreadable, model, AiProperties.ANTHROPIC.equals(provider) ? saved.getEffort() : null,
                        this::customUrlAllowed);
            }
            case SPEECH -> {
                String provider = TencentPronunciationClient.PROVIDER;
                if (unreadable) {
                    yield AiRoute.unavailable(feature, AiFeatureProblem.KEY_UNREADABLE, provider, null);
                }
                if (saved.getAccessId() == null || saved.getAppId() == null || secret == null) {
                    yield AiRoute.unavailable(feature, AiFeatureProblem.MISSING_CREDENTIALS, provider, null);
                }
                // The audio decoder (AI_FFMPEG_PATH) stays server configuration.
                if (aiProperties.getPronunciation().getFfmpegPath() == null) {
                    yield AiRoute.unavailable(feature, AiFeatureProblem.NOT_CONFIGURED, provider, null);
                }
                yield speechRoute(feature,
                        new TencentPronunciationClient.Credentials(saved.getAccessId(), secret, saved.getAppId()));
            }
            case VIDEO -> videoRoute(feature, saved.getDeploymentId(), AiFeatureProblem.MISSING_CREDENTIALS);
        };
    }

    /** A saved base URL, otherwise the provider's own (an OpenAI-compatible host has none of its own). */
    static String customBaseUrl(String provider, String savedUrl) {
        return savedUrl != null ? savedUrl : AiProperties.defaultApiBaseUrl(provider);
    }

    /** {@code urlAllowed} is asked last, once everything else is complete (it may look the host up). */
    private static AiRoute textRoute(AiFeature feature, AiFeatureSource source, String provider, String rawBaseUrl,
            String apiKey, boolean keyUnreadable, String model, String effort, Predicate<String> urlAllowed) {
        AiFeatureProblem problem = null;
        String baseUrl = AiProperties.normalizeApiBaseUrl(rawBaseUrl);
        if (provider == null || !AiProperties.SUPPORTED_PROVIDERS.contains(provider)) {
            problem = AiFeatureProblem.NOT_CONFIGURED;
        } else if (feature.kind() == AiFeature.Kind.IMAGE && !AiProperties.IMAGE_PROVIDERS.contains(provider)) {
            problem = AiFeatureProblem.NO_IMAGE_SUPPORT;
        } else if (keyUnreadable) {
            problem = AiFeatureProblem.KEY_UNREADABLE;
        } else if (apiKey == null) {
            problem = source == AiFeatureSource.DEFAULT ? AiFeatureProblem.NOT_CONFIGURED : AiFeatureProblem.MISSING_KEY;
        } else if (model == null) {
            problem = AiFeatureProblem.MISSING_MODEL;
        } else if (baseUrl == null || !urlAllowed.test(baseUrl)) {
            problem = AiFeatureProblem.INVALID_URL;
        }
        if (problem != null) {
            return AiRoute.unavailable(feature, problem, provider, model);
        }
        return new AiRoute(feature, null, provider, model, new AiTextTarget(provider, baseUrl, apiKey, model, effort),
                null, null);
    }

    private static AiRoute speechRoute(AiFeature feature, TencentPronunciationClient.Credentials credentials) {
        return new AiRoute(feature, null, TencentPronunciationClient.PROVIDER, null, null, credentials, null);
    }

    private static AiRoute videoRoute(AiFeature feature, String deploymentId, AiFeatureProblem missing) {
        if (deploymentId == null) {
            return AiRoute.unavailable(feature, missing, VIDEO_PROVIDER, null);
        }
        return new AiRoute(feature, null, VIDEO_PROVIDER, null, null, null, deploymentId);
    }
}
