package com.example.aichinese.config;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.ConfigurationProperties;

import com.example.aichinese.util.NetworkAddresses;
import com.example.aichinese.util.TextUtils;

import lombok.AccessLevel;
import lombok.Getter;
import lombok.Setter;

@Getter
@ConfigurationProperties(prefix = "app.ai")
public class AiProperties {

    private static final Logger log = LoggerFactory.getLogger(AiProperties.class);
    private static final int MAX_API_KEY_FILE_BYTES = 4096;

    /** OpenAI Responses API (GPT-5.6 Luna), the provider named in the project proposal. */
    public static final String OPENAI = "openai";

    /** Anthropic's Claude Messages API through the official Anthropic Java SDK; text and images. */
    public static final String ANTHROPIC = "anthropic";

    /** DeepSeek: the one Chat Completions alternative with an endpoint of its own. */
    public static final String DEEPSEEK = "deepseek";

    /** Any other host that speaks Chat Completions; it has no endpoint of its own. */
    public static final String OPENAI_COMPATIBLE = "openai-compatible";

    /** {@link #OPENAI}, {@link #ANTHROPIC} and the alternatives that speak Chat Completions, which are text only. */
    public static final Set<String> SUPPORTED_PROVIDERS = Set.of(OPENAI, ANTHROPIC, DEEPSEEK, OPENAI_COMPATIBLE);

    /** The providers that read learner images (handwriting photos). */
    public static final Set<String> IMAGE_PROVIDERS = Set.of(OPENAI, ANTHROPIC);

    private static final String OPENAI_API_BASE_URL = "https://api.openai.com/v1";
    private static final String ANTHROPIC_API_BASE_URL = "https://api.anthropic.com";
    private static final String DEEPSEEK_API_BASE_URL = "https://api.deepseek.com";

    /** A Tencent SOE AppID. */
    public static final Pattern SOE_APP_ID = Pattern.compile("[0-9]{1,20}");

    /** A public Tavus Embed deployment id: a conservative token of letters, digits, {@code -} and {@code _}. */
    public static final Pattern DEPLOYMENT_ID = Pattern.compile("[A-Za-z0-9_-]{1,100}");

    /** The longest API key or secret accepted (printable ASCII without spaces). */
    private static final int MAX_SECRET_LENGTH = 400;

    /**
     * The model used while {@code app.ai.model-name} is empty, for the providers that have one: GPT-5.6 Luna (the
     * project proposal's model) and Claude Opus 5.5. The Chat Completions alternatives have none, since their models
     * depend on the host.
     */
    private static final Map<String, String> DEFAULT_MODELS = Map.of(
            OPENAI, "gpt-5.6-luna",
            ANTHROPIC, "claude-opus-5-5");

    /** Claude's {@code output_config.effort} levels; none configured sends none (the model's own default). */
    public static final Set<String> EFFORT_LEVELS = Set.of("low", "medium", "high", "xhigh", "max");

    private static final Set<String> LOOPBACK_HOSTS = Set.of("localhost", "127.0.0.1", "::1");
    private static final int MIN_TIMEOUT_SECONDS = 1;
    /**
     * The longest provider deadline: safely below the shortest wait downstream, the 45 s of the Ask SparkBot stream
     * ({@code AiChatStreamRunner}) and of the browser's AI requests ({@code AI_REQUEST_CONFIG} in
     * {@code frontend/src/api/ai.ts}), so the server has always given up, logged and answered before anyone
     * stops listening for the answer.
     */
    public static final int MAX_TIMEOUT_SECONDS = 40;
    private static final int MIN_OUTPUT_TOKENS = 1;
    private static final int MAX_OUTPUT_TOKENS = 4000;

    private String provider = OPENAI;
    /** Null until configured: {@link #getApiBaseUrl()} then names the provider's own endpoint. */
    @Getter(AccessLevel.NONE)
    private String apiBaseUrl;
    private String apiKey;
    @Getter(AccessLevel.NONE)
    private boolean explicitApiKeyInvalid;
    @Setter
    private Path apiKeyFile;
    /** Null until configured: {@link #getModelName()} then names the provider's default model. */
    @Getter(AccessLevel.NONE)
    private String modelName;
    private final Pronunciation pronunciation = new Pronunciation();
    private final LiveVideo liveVideo = new LiveVideo();
    private final RateLimit rateLimit = new RateLimit();
    private int timeoutSeconds = 30;
    private int maxOutputTokens = 1200;
    /** Claude only: how much the model thinks before it answers ({@code low} keeps replies inside the AI timeout). */
    private String effort = "low";
    /**
     * The master switch of every real provider call ({@code AI_ENABLE_REAL_PROVIDER}, on by default in application.yml):
     * off, every AI feature is unavailable whatever the admin AI providers page saved.
     */
    @Setter
    private boolean enableRealProvider;

    public void setProvider(String provider) {
        this.provider = TextUtils.trimToNull(provider);
    }

    /** The provider in lower case, {@link #OPENAI} when unset. */
    public String normalizedProvider() {
        return provider == null ? OPENAI : provider.toLowerCase(Locale.ROOT);
    }

    public void setApiBaseUrl(String apiBaseUrl) {
        this.apiBaseUrl = TextUtils.trimToNull(apiBaseUrl);
    }

    /**
     * The configured base URL, otherwise the provider's own ({@link #defaultApiBaseUrl}; none for
     * {@link #OPENAI_COMPATIBLE}). So switching {@code AI_PROVIDER} alone never sends one provider's key to another
     * provider's host.
     */
    public String getApiBaseUrl() {
        return apiBaseUrl != null ? apiBaseUrl : defaultApiBaseUrl(normalizedProvider());
    }

    /**
     * The endpoint of a provider when no base URL is configured: OpenAI's, Anthropic's or DeepSeek's own API. Null for
     * {@link #OPENAI_COMPATIBLE} (and any other name): such a host has no endpoint of its own, so its key is never sent
     * to OpenAI's.
     */
    public static String defaultApiBaseUrl(String provider) {
        if (provider == null) {
            return null;
        }
        return switch (provider) {
            case OPENAI -> OPENAI_API_BASE_URL;
            case ANTHROPIC -> ANTHROPIC_API_BASE_URL;
            case DEEPSEEK -> DEEPSEEK_API_BASE_URL;
            default -> null;
        };
    }

    /**
     * The base URL without trailing slashes, or null when the API key must not be sent to it: only HTTPS (plain HTTP
     * on this machine alone), with a host and no credentials, query or fragment.
     */
    public String normalizedApiBaseUrl() {
        return normalizeApiBaseUrl(getApiBaseUrl());
    }

    /** {@link #normalizedApiBaseUrl()} for any URL: null when an API key must not be sent to it. */
    public static String normalizeApiBaseUrl(String value) {
        if (value == null) {
            return null;
        }
        String url = value.strip().replaceAll("/+$", "");
        URI uri;
        try {
            uri = HttpUrlValidation.requireAbsoluteHttpUrl(url, "AI API base URL");
        } catch (IllegalArgumentException invalid) {
            return null;
        }
        if (uri.getRawQuery() != null || uri.getRawFragment() != null) {
            return null;
        }
        String host = NetworkAddresses.normalizeHost(uri.getHost());
        boolean allowedScheme = "https".equalsIgnoreCase(uri.getScheme())
                || LOOPBACK_HOSTS.contains(host);
        return allowedScheme ? url : null;
    }

    /** Whether the production guards accept {@code url}: HTTPS to a public (non-loopback, non-private) host. */
    public static boolean isPublicHttpsUrl(String url) {
        try {
            HttpUrlValidation.requirePublicHttpsUrl(url, "AI API base URL", "in production");
            return true;
        } catch (IllegalStateException rejected) {
            return false;
        }
    }

    public void setApiKey(String apiKey) {
        this.apiKey = parseApiKey(apiKey);
        this.explicitApiKeyInvalid = !TextUtils.isBlankOrSpaces(apiKey) && this.apiKey == null;
    }

    /**
     * Whether {@code AI_API_KEY} was given but is not a usable bearer token (inner spaces, control or non-ASCII
     * characters): {@link #getApiKey()} then has no key, and the production guard refuses to start.
     */
    public boolean hasInvalidExplicitApiKey() {
        return explicitApiKeyInvalid;
    }

    /** An explicit key takes precedence. Read the optional private file at use time so saving a key takes effect immediately. */
    public String getApiKey() {
        if (explicitApiKeyInvalid) {
            return null;
        }
        if (apiKey != null || apiKeyFile == null) {
            return apiKey;
        }
        try (InputStream in = Files.newInputStream(apiKeyFile)) {
            byte[] raw = in.readNBytes(MAX_API_KEY_FILE_BYTES + 1);
            if (raw.length > MAX_API_KEY_FILE_BYTES) {
                log.warn("Ignoring AI API key file because it exceeds {} bytes.", MAX_API_KEY_FILE_BYTES);
                return null;
            }
            return parseApiKey(new String(raw, StandardCharsets.UTF_8));
        } catch (NoSuchFileException missing) {
            return null;
        } catch (IOException unreadable) {
            log.warn("Could not read AI API key file ({}).", unreadable.getClass().getSimpleName());
            return null;
        }
    }

    /** Whether {@code key} can be sent as a bearer token or secret: 1 to 400 printable ASCII characters, no spaces. */
    public static boolean isValidSecret(String key) {
        return key != null && !key.isEmpty() && key.length() <= MAX_SECRET_LENGTH && isPrintableToken(key);
    }

    /** Whether {@code value} is printable ASCII without spaces. */
    public static boolean isPrintableToken(String value) {
        return value.chars().allMatch(c -> c >= '!' && c <= '~');
    }

    /** Strips optional UTF-8 BOM and surrounding whitespace, accepting only printable non-whitespace ASCII bearer tokens. */
    private static String parseApiKey(String raw) {
        if (raw == null) {
            return null;
        }
        String key = (raw.startsWith("\uFEFF") ? raw.substring(1) : raw).strip();
        return !key.isEmpty() && isPrintableToken(key) ? key : null;
    }

    public void setModelName(String modelName) {
        this.modelName = TextUtils.trimToNull(modelName);
    }

    /**
     * The configured model, otherwise the provider's default (none for deepseek and openai-compatible). So switching
     * {@code AI_PROVIDER} alone never sends one provider's model name to another provider.
     */
    public String getModelName() {
        return modelName != null ? modelName : defaultModel(normalizedProvider());
    }

    /** The model a provider uses when none is named: none for deepseek and openai-compatible. */
    public static String defaultModel(String provider) {
        return provider == null ? null : DEFAULT_MODELS.get(provider);
    }

    public void setTimeoutSeconds(int timeoutSeconds) {
        this.timeoutSeconds = requireRange(
                timeoutSeconds, MIN_TIMEOUT_SECONDS, MAX_TIMEOUT_SECONDS, "AI timeout", " seconds");
    }

    public void setMaxOutputTokens(int maxOutputTokens) {
        this.maxOutputTokens = requireRange(
                maxOutputTokens, MIN_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS, "AI max output tokens", "");
    }

    /** One of low, medium, high, xhigh or max (any case); blank sends no effort, for models without the setting. */
    public void setEffort(String effort) {
        String level = TextUtils.trimToNull(effort);
        if (level == null) {
            this.effort = null;
            return;
        }
        level = level.toLowerCase(Locale.ROOT);
        if (!EFFORT_LEVELS.contains(level)) {
            throw new IllegalArgumentException("AI effort must be one of low, medium, high, xhigh or max, or blank.");
        }
        this.effort = level;
    }

    private static int requireRange(int value, int min, int max, String label, String suffix) {
        if (value < min || value > max) {
            throw new IllegalArgumentException(label + " must be between " + min + " and " + max + suffix + ".");
        }
        return value;
    }

    @Override
    public String toString() {
        return "AiProperties[provider=" + provider
                + ", modelName=" + modelName
                + ", timeoutSeconds=" + timeoutSeconds
                + ", maxOutputTokens=" + maxOutputTokens
                + ", effort=" + effort
                + ", enableRealProvider=" + enableRealProvider
                + "]";
    }

    /** Credentials for Tencent Cloud's New Age oral evaluation service and the local audio decoder. */
    @Getter
    public static class Pronunciation {

        private String secretId;
        private String secretKey;
        private String soeAppId;
        private String ffmpegPath = "ffmpeg";

        public boolean configured() {
            return secretId != null && secretKey != null && soeAppId != null && SOE_APP_ID.matcher(soeAppId).matches()
                    && ffmpegPath != null;
        }

        public void setSecretId(String secretId) {
            this.secretId = TextUtils.trimToNull(secretId);
        }

        public void setSecretKey(String secretKey) {
            this.secretKey = TextUtils.trimToNull(secretKey);
        }

        public void setSoeAppId(String soeAppId) {
            this.soeAppId = TextUtils.trimToNull(soeAppId);
        }

        public void setFfmpegPath(String ffmpegPath) {
            this.ffmpegPath = TextUtils.trimToNull(ffmpegPath);
        }
    }

    /** The server's Tavus live video deployment ({@code app.ai.live-video.deployment-id}, env TAVUS_DEPLOYMENT_ID). */
    @Getter
    public static class LiveVideo {

        /** A public Tavus Embed deployment id; null when none is configured. */
        private String deploymentId;

        public void setDeploymentId(String deploymentId) {
            String id = TextUtils.trimToNull(deploymentId);
            if (id != null && !DEPLOYMENT_ID.matcher(id).matches()) {
                throw new IllegalArgumentException(
                        "TAVUS_DEPLOYMENT_ID must be 1 to 100 letters, digits, hyphens or underscores.");
            }
            this.deploymentId = id;
        }
    }

    /** Per-user AI request quota bounds under {@code app.ai.rate-limit}. */
    @Getter
    public static class RateLimit {

        private int requestsPerMinute = 10;
        private int requestsPerDay = 100;

        public void setRequestsPerMinute(int requestsPerMinute) {
            if (requestsPerMinute < 1) {
                throw new IllegalArgumentException("AI rate limits must be positive.");
            }
            this.requestsPerMinute = requestsPerMinute;
        }

        public void setRequestsPerDay(int requestsPerDay) {
            if (requestsPerDay < 1) {
                throw new IllegalArgumentException("AI rate limits must be positive.");
            }
            this.requestsPerDay = requestsPerDay;
        }
    }
}
