package com.example.aichinese.service;

import static org.springframework.http.HttpStatus.CONFLICT;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.EmailProperties;
import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.dto.ai.AdminAiSettingsResponse;
import com.example.aichinese.dto.ai.AdminAiSettingsUpdateRequest;
import com.example.aichinese.dto.system.PublicPlatformSettingsResponse;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.SystemSetting;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.repository.AuditLogRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.ai.AiAvailabilityService;
import com.example.aichinese.service.ai.AiRoute;
import com.example.aichinese.service.ai.AiUsageLimiter;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * Platform settings that take effect at runtime, edited on the admin AI Settings page:
 * <ul>
 *   <li>{@code ai_disclaimer_text} &ndash; the AI notice shown with every AI answer;</li>
 *   <li>{@code sensitive_word_filter_enabled} &ndash; enforced by {@link ContentSafetyService} for class content and AI requests;</li>
 *   <li>{@code ai_safety_check_enabled} &ndash; enforced by {@link ContentSafetyService} for AI requests and replies.</li>
 * </ul>
 * The AI request limits are shown with them but come from the server configuration.
 */
@Service
@RequiredArgsConstructor
public class PlatformSettingsService {

    public static final String SENSITIVE_WORD_FILTER_KEY = "sensitive_word_filter_enabled";
    public static final String AI_SAFETY_CHECK_KEY = "ai_safety_check_enabled";
    /** The audit action and target type of a settings change; the latest entry is the settings' "last changed". */
    public static final String SETTINGS_UPDATED_ACTION = "ADMIN_PLATFORM_SETTINGS_UPDATED";
    public static final String TARGET_SYSTEM_SETTING = "SYSTEM_SETTING";

    public static final String DEFAULT_AI_DISCLAIMER_TEXT =
            "AI can make mistakes.";

    private static final SettingDefinition AI_DISCLAIMER_TEXT =
            new SettingDefinition("ai_disclaimer_text", DEFAULT_AI_DISCLAIMER_TEXT);
    private static final SettingDefinition SENSITIVE_WORD_FILTER = new SettingDefinition(SENSITIVE_WORD_FILTER_KEY, "true");
    private static final SettingDefinition AI_SAFETY_CHECK = new SettingDefinition(AI_SAFETY_CHECK_KEY, "true");

    /** Every platform setting with its default value, in seeding order. */
    public static final List<SettingDefinition> SETTING_DEFINITIONS =
            List.of(AI_DISCLAIMER_TEXT, SENSITIVE_WORD_FILTER, AI_SAFETY_CHECK);
    private static final List<String> AI_SETTING_KEYS =
            SETTING_DEFINITIONS.stream().map(SettingDefinition::key).toList();

    private final SystemSettingRepository systemSettingRepository;
    private final AuditLogRepository auditLogRepository;
    private final AuditLogService auditLogService;
    private final CurrentAccount currentAccount;
    private final AiUsageLimiter aiUsageLimiter;
    private final AiAvailabilityService aiAvailabilityService;
    private final EmailProperties emailProperties;
    private final UploadProperties uploadProperties;

    @Transactional(readOnly = true)
    public AdminAiSettingsResponse getAiSettings() {
        return aiSettingsResponse(EditableSettings.read(byKey(systemSettingRepository.findBySettingKeyIn(AI_SETTING_KEYS))),
                lastSettingsChange());
    }

    private static Map<String, SystemSetting> byKey(List<SystemSetting> rows) {
        return rows.stream().collect(Collectors.toMap(SystemSetting::getSettingKey, Function.identity()));
    }

    private record EditableSettings(String notice, boolean wordFilter, boolean safetyCheck) {
        private static EditableSettings read(Map<String, SystemSetting> rows) {
            return new EditableSettings(AI_DISCLAIMER_TEXT.valueIn(rows),
                    enabled(SENSITIVE_WORD_FILTER.valueIn(rows)),
                    enabled(AI_SAFETY_CHECK.valueIn(rows)));
        }

        private String revision() {
            return SecureTokens.sha256Hex(wordFilter + ":" + safetyCheck + ":" + notice);
        }
    }

    /** A write that would change saved values must identify the snapshot the editor saw. */
    public static void requireCurrentRevision(String expected, String current) {
        if (!current.equals(expected)) {
            throw new ResponseStatusException(CONFLICT, "These settings changed. Review the saved values before editing again.");
        }
    }

    private AuditLog lastSettingsChange() {
        return auditLogRepository.findFirstByActionTypeOrderByIdDesc(SETTINGS_UPDATED_ACTION).orElse(null);
    }

    private AdminAiSettingsResponse aiSettingsResponse(EditableSettings settings, AuditLog lastChange) {
        return new AdminAiSettingsResponse(
                settings.notice(),
                settings.wordFilter(),
                settings.safetyCheck(),
                settings.revision(),
                aiUsageLimiter.requestsPerMinute(),
                aiUsageLimiter.requestsPerDay(),
                lastChange == null ? null : lastChange.getCreatedAt(),
                lastChange == null ? null : AuditLogService.actorName(lastChange));
    }

    @Transactional(readOnly = true)
    public String aiDisclaimerText() {
        return stringSetting(AI_DISCLAIMER_TEXT);
    }

    @Transactional(readOnly = true)
    public PublicPlatformSettingsResponse getPublicPlatformSettings() {
        Map<AiFeature, AiRoute> routes = aiAvailabilityService.resolveAll();
        List<String> providers = routes.values().stream()
                .filter(route -> route.feature().kind().textProvider() && route.available())
                .map(AiRoute::provider)
                .distinct()
                .sorted()
                .toList();
        AiRoute handwriting = routes.get(AiFeature.HANDWRITING_CHECK);
        return new PublicPlatformSettingsResponse(
                stringSetting(AI_DISCLAIMER_TEXT),
                providers,
                routes.get(AiFeature.XIAOMEI_CONVERSATION).available(),
                routes.get(AiFeature.LEARNING_PLAN).available(),
                handwriting.available() ? handwriting.provider() : null,
                routes.get(AiFeature.PRONUNCIATION_CHECK).available(),
                routes.get(AiFeature.LIVE_VIDEO).deploymentId(),
                emailProperties.enabled(),
                uploadProperties.getSupportScreenshotMaxFileSize().toBytes());
    }

    /** Applies to class content and AI input. */
    @Transactional(readOnly = true)
    public boolean sensitiveWordFilterEnabled() {
        return enabled(stringSetting(SENSITIVE_WORD_FILTER));
    }

    /** Admin "AI safety check" toggle, enforced by {@link ContentSafetyService}. */
    @Transactional(readOnly = true)
    public boolean aiSafetyCheckEnabled() {
        return enabled(stringSetting(AI_SAFETY_CHECK));
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminAiSettingsResponse updateAiSettings(SecurityUserDetails currentUser, AdminAiSettingsUpdateRequest request,
            String expectedRevision) {
        User admin = currentAccount.lock(currentUser);
        Map<String, SystemSetting> existing = byKey(systemSettingRepository.findLockedBySettingKeyInOrderBySettingKeyAsc(AI_SETTING_KEYS));
        EditableSettings current = EditableSettings.read(existing);
        EditableSettings wanted = new EditableSettings(AI_DISCLAIMER_TEXT.valueOrDefault(request.aiNoticeText()),
                request.sensitiveWordFilter(), request.aiSafetyCheck());
        if (current.equals(wanted)) {
            return aiSettingsResponse(current, lastSettingsChange());
        }
        requireCurrentRevision(expectedRevision, current.revision());
        upsertSetting(existing, AI_DISCLAIMER_TEXT, wanted.notice());
        upsertSetting(existing, SENSITIVE_WORD_FILTER, Boolean.toString(wanted.wordFilter()));
        upsertSetting(existing, AI_SAFETY_CHECK, Boolean.toString(wanted.safetyCheck()));
        AuditLog lastChange = auditLogService.record(admin, SETTINGS_UPDATED_ACTION, TARGET_SYSTEM_SETTING, null,
                describeChange(current, wanted));
        return aiSettingsResponse(wanted, lastChange);
    }

    /** "Admin changed the AI notice and switched the AI safety check off.": only what is different. */
    private static String describeChange(EditableSettings current, EditableSettings wanted) {
        List<String> changes = new ArrayList<>();
        if (!current.notice().equals(wanted.notice())) {
            changes.add("changed the AI notice");
        }
        if (current.wordFilter() != wanted.wordFilter()) {
            changes.add("switched the sensitive-word filter " + (wanted.wordFilter() ? "on" : "off"));
        }
        if (current.safetyCheck() != wanted.safetyCheck()) {
            changes.add("switched the AI safety check " + (wanted.safetyCheck() ? "on" : "off"));
        }
        return "Admin " + String.join(" and ", changes) + ".";
    }

    private void upsertSetting(Map<String, SystemSetting> existing, SettingDefinition definition, String value) {
        SystemSetting setting = existing.get(definition.key());
        if (setting == null) {
            setting = definition.newSetting();
            setting.setSettingValue(value);
            systemSettingRepository.save(setting);
        } else {
            setting.setSettingValue(value);
        }
    }

    private String stringSetting(SettingDefinition definition) {
        String stored = systemSettingRepository.findValueByKey(definition.key()).orElse(null);
        return definition.valueOrDefault(stored);
    }

    /** On unless explicitly "false". */
    private static boolean enabled(String value) {
        return !"false".equalsIgnoreCase(value);
    }

    public record SettingDefinition(String key, String defaultValue) {

        private String valueIn(Map<String, SystemSetting> rows) {
            SystemSetting row = rows.get(key);
            return valueOrDefault(row == null ? null : row.getSettingValue());
        }

        private String valueOrDefault(String stored) {
            String value = TextUtils.trimToNull(stored);
            return value == null ? defaultValue : value;
        }

        public SystemSetting newSetting() {
            SystemSetting setting = new SystemSetting();
            setting.setSettingKey(key);
            setting.setSettingValue(defaultValue);
            return setting;
        }
    }
}
