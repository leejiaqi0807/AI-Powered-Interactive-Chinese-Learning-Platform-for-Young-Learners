package com.example.aichinese.service.ai;

import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.util.EnumMap;
import java.util.Map;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.data.util.Lazy;
import org.springframework.stereotype.Service;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.config.ProductionProfiles;
import com.example.aichinese.dto.ai.AdminAiProvidersDto;
import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;
import com.example.aichinese.repository.AiFeatureConfigRepository;
import com.example.aichinese.util.NetworkAddresses;

/**
 * The effective AI settings of each feature ({@link AiRoute}), read from the database on every request so every
 * backend instance agrees as soon as an admin saves: {@link AiFeatureSource#DEFAULT} (or no saved row) uses the server
 * configuration, {@link AiFeatureSource#CUSTOM} the settings saved on the admin AI providers page (secret decrypted),
 * {@link AiFeatureSource#OFF} nothing. {@code AI_ENABLE_REAL_PROVIDER=false} makes every feature unavailable whatever
 * is saved.
 */
@Service
public class AiAvailabilityService {
    @org.springframework.beans.factory.annotation.Value("${app.cost.pause-video:false}")
    private boolean pauseVideo;

    /** The provider name of the live video feature (Tavus Embed, called by the browser). */
    private static final String VIDEO_PROVIDER = "tavus";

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

    public boolean masterSwitchOn() {
        return aiProperties.isEnableRealProvider();
    }

    /**
     * Whether a saved (CUSTOM) base URL may receive the feature's key. Always outside the prod profile; under it only
     * HTTPS to a public host whose name resolves to public addresses only, so an admin cannot point a key (or "Test
     * connection") at an internal service through a DNS name. An unresolved name stays unavailable until a
     * later lookup succeeds.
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
            InetAddress[] addresses = hostResolver.resolve(host);
            for (InetAddress address : addresses) {
                if (NetworkAddresses.isNonPublicAddress(address)) {
                    return false;
                }
            }
            return addresses.length > 0;
        } catch (UnknownHostException unresolved) {
            return false;
        }
    }

    /** One feature's settings for one request: a primary-key lookup. */
    public AiRoute resolve(AiFeature feature) {
        return route(feature, configs.findById(feature).orElse(null), serverText());
    }

    /** The settings of every feature, from one query. */
    public Map<AiFeature, AiRoute> resolveAll() {
        var saved = byFeature(configs.findAll());
        var defaults = serverText();
        Map<AiFeature, AiRoute> routes = new EnumMap<>(AiFeature.class);
        for (AiFeature feature : AiFeature.values()) {
            routes.put(feature, route(feature, saved.get(feature), defaults));
        }
        return routes;
    }

    /** Whether at least one text or image feature can reach its provider now (the public health check). */
    public boolean anyTextFeatureAvailable() {
        if (!masterSwitchOn()) {
            return false;
        }
        var saved = byFeature(configs.findAll());
        var defaults = serverText();
        for (AiFeature feature : AiFeature.values()) {
            if (feature.kind().textProvider() && route(feature, saved.get(feature), defaults).available()) {
                return true;
            }
        }
        return false;
    }

    static Map<AiFeature, AiFeatureConfig> byFeature(Iterable<AiFeatureConfig> configs) {
        Map<AiFeature, AiFeatureConfig> rows = new EnumMap<>(AiFeature.class);
        configs.forEach(row -> rows.put(row.getFeature(), row));
        return rows;
    }

    /** {@code saved} is the feature's row, or null when it was never saved. */
    private AiRoute route(AiFeature feature, AiFeatureConfig saved, Lazy<AiTextTarget> defaults) {
        String secret = masterSwitchOn() && saved != null && saved.getSource() == AiFeatureSource.CUSTOM
                ? cipher.decrypt(saved.getSecretCiphertext()) : null;
        return route(feature, saved, defaults, secret);
    }

    /** The admin overview also needs to check a saved key while a feature is off or using the server default. */
    AiRoute route(AiFeature feature, AiFeatureConfig saved, Lazy<AiTextTarget> defaults, String savedSecret) {
        AiFeatureSource source = saved == null ? AiFeatureSource.DEFAULT : saved.getSource();
        if (source == AiFeatureSource.OFF || (pauseVideo && feature == AiFeature.LIVE_VIDEO)) {
            return AiRoute.unavailable(feature, masterSwitchOn() ? AiFeatureProblem.OFF : AiFeatureProblem.MASTER_SWITCH_OFF,
                    null, null);
        }
        boolean custom = source == AiFeatureSource.CUSTOM;
        if (!masterSwitchOn()) {
            // Only the provider and model are needed for the usage log. Avoid secrets and DNS altogether.
            var off = AiFeatureProblem.MASTER_SWITCH_OFF;
            return switch (feature.kind()) {
                case TEXT, IMAGE -> AiRoute.unavailable(feature, off,
                        custom ? saved.getProvider() : aiProperties.getProvider(),
                        custom ? customModel(saved) : aiProperties.getModelName());
                case SPEECH -> AiRoute.unavailable(feature, off, TencentPronunciationClient.PROVIDER, null);
                case VIDEO -> AiRoute.unavailable(feature, off, VIDEO_PROVIDER, null);
            };
        }
        return custom ? customRoute(feature, saved, savedSecret) : serverRoute(feature, defaults);
    }

    /** Resolve the server URL and key file at most once per lookup, including misses. */
    Lazy<AiTextTarget> serverText() {
        return Lazy.of(() -> new AiTextTarget(aiProperties.getProvider(), aiProperties.normalizedApiBaseUrl(),
                aiProperties.getApiKey(), aiProperties.getModelName(), aiProperties.getEffort()));
    }

    /** Report the configured defaults independently of the master switch. */
    AdminAiProvidersDto.ServerDefaults serverDefaults(Lazy<AiTextTarget> defaults) {
        AiRoute text = serverRoute(AiFeature.CHAT_TUTOR, defaults);
        return new AdminAiProvidersDto.ServerDefaults(
                new AdminAiProvidersDto.TextDefaults(text.available(), text.provider(), text.model(),
                        AiProperties.IMAGE_PROVIDERS.contains(text.provider())),
                new AdminAiProvidersDto.Configured(aiProperties.getPronunciation().configured()),
                new AdminAiProvidersDto.Configured(aiProperties.getLiveVideo().getDeploymentId() != null));
    }

    private AiRoute serverRoute(AiFeature feature, Lazy<AiTextTarget> defaults) {
        return switch (feature.kind()) {
            // The server configuration is the operator's: its URL was checked at startup (AiProductionGuard).
            case TEXT, IMAGE -> textRoute(feature, AiFeatureSource.DEFAULT, defaults.get(), false);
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

    private AiRoute customRoute(AiFeature feature, AiFeatureConfig saved, String secret) {
        boolean unreadable = saved.getSecretCiphertext() != null && secret == null;
        return switch (feature.kind()) {
            case TEXT, IMAGE -> {
                String provider = saved.getProvider();
                String url = AiProperties.normalizeApiBaseUrl(customBaseUrl(provider, saved.getApiBaseUrl()));
                yield textRoute(feature, AiFeatureSource.CUSTOM,
                        new AiTextTarget(provider, url, secret, customModel(saved), saved.getEffort()), unreadable);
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

    private static String customModel(AiFeatureConfig saved) {
        return saved.getModelName() != null ? saved.getModelName() : AiProperties.defaultModel(saved.getProvider());
    }

    /** A saved base URL, otherwise the provider's own (an OpenAI-compatible host has none of its own). */
    static String customBaseUrl(String provider, String savedUrl) {
        return savedUrl != null ? savedUrl : AiProperties.defaultApiBaseUrl(provider);
    }

    /** Check saved hosts last because validation can require a DNS lookup. */
    private AiRoute textRoute(AiFeature feature, AiFeatureSource source, AiTextTarget target, boolean keyUnreadable) {
        AiFeatureProblem problem = null;
        String provider = target.provider();
        String baseUrl = target.baseUrl();
        if (provider == null || !AiProperties.SUPPORTED_PROVIDERS.contains(provider)) {
            problem = AiFeatureProblem.NOT_CONFIGURED;
        } else if (feature.kind() == AiFeature.Kind.IMAGE && !AiProperties.IMAGE_PROVIDERS.contains(provider)) {
            problem = AiFeatureProblem.NO_IMAGE_SUPPORT;
        } else if (keyUnreadable) {
            problem = AiFeatureProblem.KEY_UNREADABLE;
        } else if (target.apiKey() == null) {
            problem = source == AiFeatureSource.DEFAULT ? AiFeatureProblem.NOT_CONFIGURED : AiFeatureProblem.MISSING_KEY;
        } else if (target.model() == null) {
            problem = AiFeatureProblem.MISSING_MODEL;
        } else if (baseUrl == null || (source == AiFeatureSource.CUSTOM && !customUrlAllowed(baseUrl))) {
            problem = AiFeatureProblem.INVALID_URL;
        }
        if (problem != null) {
            return AiRoute.unavailable(feature, problem, provider, target.model());
        }
        return new AiRoute(feature, null, provider, target.model(), target, null, null);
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
