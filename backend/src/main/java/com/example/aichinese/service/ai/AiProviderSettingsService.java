package com.example.aichinese.service.ai;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.dto.ai.AdminAiProvidersDto;
import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;
import com.example.aichinese.exception.FieldValidationException;
import com.example.aichinese.repository.AiFeatureConfigRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.security.PublicAuthRequestLimiter;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.DatabaseHealthProbe;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.util.AfterCommit;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * The admin AI providers page: which provider, key and model each AI feature uses, saved per feature without a restart
 * ({@link AiAvailabilityService} reads them on every request). Secrets are encrypted ({@link AiCredentialCipher}) and
 * never returned, logged or audited. Saves are serialised by one lock row and checked against the revision the editor
 * saw (409 when stale); saving the values already saved succeeds without a new audit entry. The request is validated
 * on its own first; checks against the saved row (the saved key) come only once the editor's revision is current, so a
 * stale editor is told to reload rather than given errors about values it never saw.
 */
@Service
@RequiredArgsConstructor
public class AiProviderSettingsService {

    public static final String UPDATE_ACTION = "ADMIN_AI_PROVIDER_UPDATE";
    public static final String APPLY_ALL_ACTION = "ADMIN_AI_PROVIDER_APPLY_ALL";
    public static final String TARGET_TYPE = "AI_FEATURE";
    /** The system_settings row every AI provider save locks, so concurrent saves (and first inserts) queue. */
    private static final String WRITE_LOCK_KEY = "ai_provider_settings_lock";
    private static final List<AiFeature> TEXT_FEATURES = Arrays.stream(AiFeature.values())
            .filter(feature -> feature.kind().textProvider())
            .toList();
    private static final String TEST_PROMPT = "Reply with OK.";
    private static final String STALE_REVISION_MESSAGE =
            "These AI provider settings changed while you were editing. Reload the page to see the saved values.";
    private static final String TEST_ANSWERED_MESSAGE = "The provider answered. The connection works.";
    /** True of a refused key, a wrong model or address, a timeout and an empty reply: the detail says which. */
    private static final String TEST_NO_ANSWER_MESSAGE =
            "The provider gave no usable answer. Check the API key, model and address.";

    private static final String NOT_FOR_THIS_FEATURE = "This setting does not apply to this feature.";
    private static final String HINT_PREFIX = "…";
    private static final int HINT_MIN_SECRET_LENGTH = 8;
    private static final int MAX_BASE_URL_LENGTH = 500;
    private static final int MAX_MODEL_LENGTH = 120;
    private static final int MAX_SECRET_ID_LENGTH = 200;
    /** Longer than any fixed summary a provider client writes, so a longer one is not shown. */
    private static final int MAX_TEST_SUMMARY_LENGTH = 120;

    private final AiFeatureConfigRepository configs;
    private final AiAvailabilityService availability;
    private final AiCredentialCipher cipher;
    private final AiProviderClient providerClient;
    private final AuditLogService auditLogService;
    private final CurrentAccount currentAccount;
    private final SystemSettingRepository systemSettings;
    private final PublicAuthRequestLimiter limiter;
    private final DatabaseHealthProbe healthProbe;

    /** The feature a path or query names; an unknown name is 404. */
    public static AiFeature feature(String name) {
        return Arrays.stream(AiFeature.values())
                .filter(feature -> feature.name().equals(name))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Unknown AI feature."));
    }

    @Transactional(readOnly = true)
    public AdminAiProvidersDto.Response overview() {
        var rows = AiAvailabilityService.byFeature(configs.findAllWithEditor());
        var defaults = availability.serverText();
        List<AdminAiProvidersDto.Feature> features = Arrays.stream(AiFeature.values())
                .map(feature -> rows.computeIfAbsent(feature, AiProviderSettingsService::newRow))
                .map(row -> featureResponse(row, availability.route(row.getFeature(), row, defaults)))
                .toList();
        return new AdminAiProvidersDto.Response(availability.masterSwitchOn(), availability.serverDefaults(defaults), features);
    }

    private AdminAiProvidersDto.Feature featureResponse(AiFeatureConfig row, AiRoute route) {
        AiFeature feature = row.getFeature();
        boolean text = feature.kind().textProvider();
        boolean secretSet = row.getSecretCiphertext() != null;
        AdminAiProvidersDto.Status status = new AdminAiProvidersDto.Status(
                route.available(), route.provider(), route.model(),
                route.problem() == null ? null : route.problem().name());
        return new AdminAiProvidersDto.Feature(
                feature,
                feature.kind(),
                row.getSource(),
                revision(row),
                row.getProvider(),
                row.getApiBaseUrl(),
                row.getModelName(),
                row.getEffort(),
                text && secretSet,
                text && secretSet ? row.getSecretHint() : null,
                row.getAccessId(),
                row.getAppId(),
                !text && secretSet,
                !text && secretSet ? row.getSecretHint() : null,
                row.getDeploymentId(),
                secretSet && cipher.decrypt(row.getSecretCiphertext()) == null,
                status,
                row.getUpdatedAt(),
                row.getUpdatedByUser() == null ? null : row.getUpdatedByUser().getDisplayName());
    }

    /** 0 for a feature never saved, then 1, 2, ... for each save. */
    static long revision(AiFeatureConfig row) {
        return row == null || row.getVersion() == null ? 0 : row.getVersion() + 1;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminAiProvidersDto.Response update(SecurityUserDetails admin, AiFeature feature,
            AdminAiProvidersDto.UpdateRequest request, Long expectedRevision) {
        User editor = lockWrites(admin);
        AiFeatureConfig row = configs.findLocked(feature).orElseGet(() -> newRow(feature));
        Errors errors = new Errors();
        Wanted wanted = validate(feature, request, row, errors);
        boolean needsSecret = wanted.source() == AiFeatureSource.CUSTOM && feature.kind() != AiFeature.Kind.VIDEO;
        String savedSecret = needsSecret ? cipher.decrypt(row.getSecretCiphertext()) : null;
        if (errors.isEmpty() && wanted.matches(row, needsSecret, savedSecret)) {
            return overview();
        }
        if (!isCurrent(expectedRevision, row)) {
            // Report only problems in the submitted values until the editor sees the current revision.
            errors.throwIfAny();
            throw new ResponseStatusException(CONFLICT, STALE_REVISION_MESSAGE);
        }
        if (needsSecret && wanted.newSecret() == null) {
            checkSavedSecret(feature, wanted, row, savedSecret, errors);
        }
        errors.throwIfAny();
        wanted.applyTo(row, cipher);
        row.setUpdatedByUser(editor);
        configs.saveAndFlush(row);
        AfterCommit.run(healthProbe::expire);
        auditLogService.record(admin, UPDATE_ACTION,
                new AuditLogService.AuditTarget(TARGET_TYPE, null, feature.name()), describe(feature, wanted));
        return overview();
    }

    /**
     * Copies a TEXT or IMAGE feature's saved CUSTOM settings (provider, base URL, model, effort and key) to every TEXT
     * feature, and to the handwriting check when the provider reads images. A feature an admin switched OFF stays off.
     * Verify the source and every target that would change against the confirmation snapshot. Older clients send
     * only the source revision. Already matching settings make a retry safe even after a successful first copy.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminAiProvidersDto.Response applyToAll(SecurityUserDetails admin, AiFeature from, Long expectedRevision,
            Map<AiFeature, Long> targetRevisions) {
        if (!from.kind().textProvider()) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "Only the settings of a text or handwriting feature can be used for all text features.");
        }
        User editor = lockWrites(admin);
        var rows = AiAvailabilityService.byFeature(configs.findLockedIn(TEXT_FEATURES));
        AiFeatureConfig source = rows.get(from);
        if (!isCurrent(expectedRevision, source)) {
            throw new ResponseStatusException(CONFLICT, STALE_REVISION_MESSAGE);
        }
        if (source == null || source.getSource() != AiFeatureSource.CUSTOM) {
            throw new ResponseStatusException(BAD_REQUEST, "Save this feature with its own (Custom) settings first.");
        }
        String sourceKey = cipher.decrypt(source.getSecretCiphertext());
        if (sourceKey == null) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "The saved key of this feature can no longer be read. Enter it again and save first.");
        }
        boolean readsImages = AiProperties.IMAGE_PROVIDERS.contains(source.getProvider());
        List<AiFeatureConfig> changed = new ArrayList<>();
        for (AiFeature target : TEXT_FEATURES) {
            if (target == from || (target.kind() == AiFeature.Kind.IMAGE && !readsImages)) {
                continue;
            }
            AiFeatureConfig row = rows.get(target);
            if (row != null && (row.getSource() == AiFeatureSource.OFF || sameTextSettings(row, source, sourceKey))) {
                continue;
            }
            if (targetRevisions != null && !isCurrent(targetRevisions.get(target), row)) {
                throw new ResponseStatusException(CONFLICT, STALE_REVISION_MESSAGE);
            }
            AiFeatureConfig copy = row != null ? row : newRow(target);
            copy.setSource(AiFeatureSource.CUSTOM);
            copy.setProvider(source.getProvider());
            copy.setApiBaseUrl(source.getApiBaseUrl());
            copy.setModelName(source.getModelName());
            copy.setEffort(source.getEffort());
            copy.setSecretCiphertext(source.getSecretCiphertext());
            copy.setSecretHint(source.getSecretHint());
            copy.setUpdatedByUser(editor);
            changed.add(copy);
        }
        if (!changed.isEmpty()) {
            configs.saveAllAndFlush(changed);
            AfterCommit.run(healthProbe::expire);
            String names = changed.stream().map(row -> row.getFeature().name()).collect(Collectors.joining(", "));
            auditLogService.record(admin, APPLY_ALL_ACTION,
                    new AuditLogService.AuditTarget(TARGET_TYPE, null, from.name()),
                    "Admin used the " + from.name() + " AI provider settings (" + source.getProvider() + ") for "
                            + names + ".");
        }
        return overview();
    }

    private boolean sameTextSettings(AiFeatureConfig row, AiFeatureConfig source, String sourceKey) {
        return row.getSource() == AiFeatureSource.CUSTOM
                && Objects.equals(row.getProvider(), source.getProvider())
                && Objects.equals(row.getApiBaseUrl(), source.getApiBaseUrl())
                && Objects.equals(row.getModelName(), source.getModelName())
                && Objects.equals(row.getEffort(), source.getEffort())
                // The source's key is readable (checked before), so a row without a readable key never matches.
                && sourceKey.equals(cipher.decrypt(row.getSecretCiphertext()));
    }

    /**
     * Sends {@value #TEST_PROMPT} with a TEXT or IMAGE feature's saved effective settings, outside the learner quota and
     * the usage log; at most a few per admin (the limiter's per-account bucket).
     */
    public AdminAiProvidersDto.TestResponse test(SecurityUserDetails admin, AiFeature feature) {
        if (!feature.kind().textProvider()) {
            throw new ResponseStatusException(BAD_REQUEST, "Only text and handwriting features can be tested.");
        }
        limiter.checkAiConnectionTestAllowed(admin.getUserId());
        AiRoute route = availability.resolve(feature);
        if (!route.available()) {
            return new AdminAiProvidersDto.TestResponse(false, problemMessage(route.problem()), null);
        }
        AiProviderResult result;
        try {
            result = providerClient.generateText(route.text(), new AiProviderPrompt("CONNECTION_TEST",
                    "This is a connection test from the MandarinSpark admin page. " + TEST_PROMPT,
                    TEST_PROMPT, false, List.of(), null));
        } catch (RuntimeException failure) {
            result = AiProviderResult.failure(AiGateway.PROVIDER_FAILED_ERROR);
        }
        if (result.success()) {
            return new AdminAiProvidersDto.TestResponse(true, TEST_ANSWERED_MESSAGE, null);
        }
        return new AdminAiProvidersDto.TestResponse(false, TEST_NO_ANSWER_MESSAGE, safeSummary(result));
    }

    /** The provider clients' summaries are fixed sentences (an HTTP status at most); anything else is generic. */
    private static String safeSummary(AiProviderResult result) {
        String summary = result.errorSummary();
        return summary == null || summary.length() > MAX_TEST_SUMMARY_LENGTH ? AiGateway.PROVIDER_FAILED_ERROR : summary;
    }

    /** The fixed sentence "Test connection" shows for an unavailable feature. */
    static String problemMessage(AiFeatureProblem problem) {
        return switch (problem) {
            case MASTER_SWITCH_OFF -> "AI is switched off on the server (AI_ENABLE_REAL_PROVIDER is false).";
            case OFF -> "This feature is switched off.";
            case NOT_CONFIGURED -> "The server default has no AI provider for this feature.";
            case MISSING_KEY -> "Enter the API key and save first.";
            case MISSING_MODEL -> "Enter the model name and save first.";
            case INVALID_URL -> "The API base URL is not allowed.";
            case KEY_UNREADABLE -> "The saved key can no longer be read. Enter it again and save.";
            case NO_IMAGE_SUPPORT -> "This provider cannot read images.";
            case MISSING_CREDENTIALS -> "The saved settings are incomplete.";
        };
    }

    /** Whether {@code expectedRevision} is the revision of {@code row} (0 when never saved); missing is stale. */
    private static boolean isCurrent(Long expectedRevision, AiFeatureConfig row) {
        return expectedRevision != null && expectedRevision == revision(row);
    }

    /** As for other platform settings, lock and revalidate the editor before taking the settings lock. */
    private User lockWrites(SecurityUserDetails admin) {
        User editor = currentAccount.lock(admin);
        systemSettings.lockOrCreateEmpty(WRITE_LOCK_KEY, LocalDateTime.now());
        return editor;
    }

    private static AiFeatureConfig newRow(AiFeature feature) {
        AiFeatureConfig row = new AiFeatureConfig();
        row.setFeature(feature);
        row.setSource(AiFeatureSource.DEFAULT);
        return row;
    }

    private static String describe(AiFeature feature, Wanted wanted) {
        StringBuilder text = new StringBuilder("Admin set ").append(feature.name()).append(" to ").append(wanted.source());
        if (wanted.source() == AiFeatureSource.CUSTOM && feature.kind().textProvider()) {
            text.append(" (").append(wanted.provider()).append(')');
        }
        if (wanted.newSecret() != null) {
            text.append(feature.kind().textProvider() ? " with a new API key" : " with a new SecretKey");
        }
        return text.append('.').toString();
    }

    // Validation

    /** The values a save asks for: CUSTOM values validated; DEFAULT and OFF keep the saved ones. */
    private record Wanted(
            AiFeatureSource source,
            String provider,
            String apiBaseUrl,
            String modelName,
            String effort,
            String accessId,
            String appId,
            String deploymentId,
            String newSecret) {

        static Wanted keeping(AiFeatureSource source, AiFeatureConfig row) {
            return new Wanted(source, row.getProvider(), row.getApiBaseUrl(), row.getModelName(), row.getEffort(),
                    row.getAccessId(), row.getAppId(), row.getDeploymentId(), null);
        }

        /**
         * Whether saving would change nothing (a retry of the same values, or DEFAULT for a feature never saved). A
         * save without a new secret never matches a row whose secret it needs but cannot read: that save is refused.
         */
        boolean matches(AiFeatureConfig row, boolean needsSecret, String savedSecret) {
            return source == row.getSource()
                    && Objects.equals(provider, row.getProvider())
                    && Objects.equals(apiBaseUrl, row.getApiBaseUrl())
                    && Objects.equals(modelName, row.getModelName())
                    && Objects.equals(effort, row.getEffort())
                    && Objects.equals(accessId, row.getAccessId())
                    && Objects.equals(appId, row.getAppId())
                    && Objects.equals(deploymentId, row.getDeploymentId())
                    && (newSecret == null ? !needsSecret || savedSecret != null : newSecret.equals(savedSecret));
        }

        void applyTo(AiFeatureConfig row, AiCredentialCipher cipher) {
            row.setSource(source);
            row.setProvider(provider);
            row.setApiBaseUrl(apiBaseUrl);
            row.setModelName(modelName);
            row.setEffort(effort);
            row.setAccessId(accessId);
            row.setAppId(appId);
            row.setDeploymentId(deploymentId);
            if (newSecret != null) {
                row.setSecretCiphertext(cipher.encrypt(newSecret));
                row.setSecretHint(hint(newSecret));
            }
        }

        @Override
        public String toString() {
            return "Wanted[source=" + source + ", provider=" + provider + "]";
        }
    }

    /** {@code …} and the secret's last four characters; only {@code …} for a short secret. */
    static String hint(String secret) {
        return secret.length() < HINT_MIN_SECRET_LENGTH
                ? HINT_PREFIX
                : HINT_PREFIX + secret.substring(secret.length() - 4);
    }

    /**
     * Checks the request on its own: a field of another kind or a missing source is refused at once, the CUSTOM values
     * add their errors to {@code errors}. {@code row} only supplies the values kept from it (other kinds' fields, and
     * everything for DEFAULT and OFF); the checks against it are {@link #checkSavedSecret}.
     */
    private Wanted validate(AiFeature feature, AdminAiProvidersDto.UpdateRequest request, AiFeatureConfig row,
            Errors errors) {
        String provider = TextUtils.trimToNull(request.provider());
        String apiBaseUrl = TextUtils.trimToNull(request.apiBaseUrl());
        String modelName = TextUtils.trimToNull(request.modelName());
        String effort = TextUtils.trimToNull(request.effort());
        String apiKey = TextUtils.trimToNull(request.apiKey());
        String secretId = TextUtils.trimToNull(request.secretId());
        String secretKey = TextUtils.trimToNull(request.secretKey());
        String appId = TextUtils.trimToNull(request.appId());
        String deploymentId = TextUtils.trimToNull(request.deploymentId());

        AiFeature.Kind kind = feature.kind();
        boolean text = kind.textProvider();
        errors.unlessNull(!text, "provider", provider);
        errors.unlessNull(!text, "apiBaseUrl", apiBaseUrl);
        errors.unlessNull(!text, "modelName", modelName);
        errors.unlessNull(!text, "effort", effort);
        errors.unlessNull(!text, "apiKey", apiKey);
        errors.unlessNull(kind != AiFeature.Kind.SPEECH, "secretId", secretId);
        errors.unlessNull(kind != AiFeature.Kind.SPEECH, "secretKey", secretKey);
        errors.unlessNull(kind != AiFeature.Kind.SPEECH, "appId", appId);
        errors.unlessNull(kind != AiFeature.Kind.VIDEO, "deploymentId", deploymentId);
        if (request.source() == null) {
            errors.add("source", "Choose where this feature's settings come from.");
        }
        errors.throwIfAny();
        if (request.source() != AiFeatureSource.CUSTOM) {
            return Wanted.keeping(request.source(), row);
        }
        return switch (kind) {
            case TEXT, IMAGE -> validateText(kind, provider, apiBaseUrl, modelName, effort, apiKey, row, errors);
            case SPEECH -> validateSpeech(secretId, secretKey, appId, errors);
            case VIDEO -> validateVideo(deploymentId, errors);
        };
    }

    /**
     * The checks against the saved row, once the editor's revision is current: CUSTOM text and pronunciation settings
     * without a new secret need a saved one that can still be read, and a saved API key is only ever sent where it
     * was entered for (the same provider and effective base URL).
     */
    private static void checkSavedSecret(AiFeature feature, Wanted wanted, AiFeatureConfig row,
            String savedSecret, Errors errors) {
        boolean text = feature.kind().textProvider();
        String field = text ? "apiKey" : "secretKey";
        if (row.getSecretCiphertext() == null) {
            errors.add(field, text ? "Enter the API key." : "Enter the Tencent SecretKey.");
        } else if (savedSecret == null) {
            errors.add(field, text
                    ? "The saved key can no longer be read. Enter the API key again."
                    : "The saved SecretKey can no longer be read. Enter it again.");
        } else if (text && wanted.provider() != null && (!wanted.provider().equals(row.getProvider())
                || !Objects.equals(AiAvailabilityService.customBaseUrl(wanted.provider(), wanted.apiBaseUrl()),
                        AiAvailabilityService.customBaseUrl(row.getProvider(), row.getApiBaseUrl())))) {
            errors.add("apiKey", "Enter the API key again: the provider or its address changed.");
        }
    }

    private Wanted validateText(AiFeature.Kind kind, String rawProvider, String rawUrl, String modelName,
            String rawEffort, String apiKey, AiFeatureConfig row, Errors errors) {
        String provider = rawProvider == null ? null : rawProvider.toLowerCase(Locale.ROOT);
        if (provider == null) {
            errors.add("provider", "Choose an AI provider.");
        } else if (!AiProperties.SUPPORTED_PROVIDERS.contains(provider)) {
            errors.add("provider", "Choose OpenAI, Anthropic, DeepSeek or an OpenAI-compatible provider.");
            provider = null;
        } else if (kind == AiFeature.Kind.IMAGE && !AiProperties.IMAGE_PROVIDERS.contains(provider)) {
            errors.add("provider", "Handwriting checks need OpenAI or Anthropic, which can read images.");
        }

        String apiBaseUrl = null;
        if (rawUrl != null && rawUrl.length() > MAX_BASE_URL_LENGTH) {
            errors.add("apiBaseUrl", "Enter an API base URL of up to 500 characters.");
        } else if (rawUrl != null) {
            apiBaseUrl = AiProperties.normalizeApiBaseUrl(rawUrl);
            if (apiBaseUrl == null) {
                errors.add("apiBaseUrl", "Enter an HTTPS address without a user name, password, query or fragment. "
                        + "Plain HTTP is allowed for this computer (localhost) only.");
            } else if (!availability.customUrlAllowed(apiBaseUrl)) {
                errors.add("apiBaseUrl", "Enter an HTTPS address of a public host.");
            }
        } else if (AiProperties.OPENAI_COMPATIBLE.equals(provider)) {
            errors.add("apiBaseUrl", "Enter the API base URL of the OpenAI-compatible provider.");
        }

        if (modelName != null && (modelName.length() > MAX_MODEL_LENGTH || !AiProperties.isPrintableToken(modelName))) {
            errors.add("modelName", "Enter a model name of up to 120 characters without spaces.");
        } else if (modelName == null && provider != null && AiProperties.defaultModel(provider) == null) {
            errors.add("modelName", "Enter the model name for this provider.");
        }

        String effort = rawEffort == null ? null : rawEffort.toLowerCase(Locale.ROOT);
        if (effort != null && provider != null && !AiProperties.ANTHROPIC.equals(provider)) {
            errors.add("effort", "Effort applies to Anthropic models only. Leave it empty.");
        } else if (effort != null && !AiProperties.EFFORT_LEVELS.contains(effort)) {
            errors.add("effort", "Choose low, medium, high, xhigh or max, or leave effort empty.");
        }

        if (apiKey != null && !AiProperties.isValidSecret(apiKey)) {
            errors.add("apiKey", "Enter an API key of up to 400 printable characters without spaces.");
        }
        return new Wanted(AiFeatureSource.CUSTOM, provider, apiBaseUrl, modelName, effort,
                row.getAccessId(), row.getAppId(), row.getDeploymentId(), apiKey);
    }

    private static Wanted validateSpeech(String secretId, String secretKey, String appId, Errors errors) {
        if (secretId == null) {
            errors.add("secretId", "Enter the Tencent SecretId.");
        } else if (secretId.length() > MAX_SECRET_ID_LENGTH || !AiProperties.isPrintableToken(secretId)) {
            errors.add("secretId", "Enter a SecretId of up to 200 characters without spaces.");
        }
        if (appId == null) {
            errors.add("appId", "Enter the Tencent AppID.");
        } else if (!AiProperties.SOE_APP_ID.matcher(appId).matches()) {
            errors.add("appId", "Enter the AppID as 1 to 20 digits.");
        }
        if (secretKey != null && !AiProperties.isValidSecret(secretKey)) {
            errors.add("secretKey", "Enter a SecretKey of up to 400 printable characters without spaces.");
        }
        return new Wanted(AiFeatureSource.CUSTOM, null, null, null, null, secretId, appId, null, secretKey);
    }

    private static Wanted validateVideo(String deploymentId, Errors errors) {
        if (deploymentId == null) {
            errors.add("deploymentId", "Enter the Tavus deployment ID.");
        } else if (!AiProperties.DEPLOYMENT_ID.matcher(deploymentId).matches()) {
            errors.add("deploymentId", "Enter a deployment ID of up to 100 letters, digits, hyphens or underscores.");
        }
        return new Wanted(AiFeatureSource.CUSTOM, null, null, null, null, null, null, deploymentId, null);
    }

    private static final class Errors {

        private final Map<String, List<String>> byField = new LinkedHashMap<>();

        void add(String field, String message) {
            byField.computeIfAbsent(field, ignored -> new ArrayList<>()).add(message);
        }

        /** A field of another kind of feature must be empty. */
        void unlessNull(boolean foreign, String field, String value) {
            if (foreign && value != null) {
                add(field, NOT_FOR_THIS_FEATURE);
            }
        }

        boolean isEmpty() {
            return byField.isEmpty();
        }

        void throwIfAny() {
            if (!byField.isEmpty()) {
                throw new FieldValidationException(byField);
            }
        }
    }
}
