package com.example.aichinese.config.seed;

import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.config.ProductionProfiles;
import com.example.aichinese.dto.auth.LoginRequest;
import com.example.aichinese.dto.auth.MaxUtf8Bytes;
import com.example.aichinese.entity.Badge;
import com.example.aichinese.entity.LearningCategory;
import com.example.aichinese.entity.Role;
import com.example.aichinese.entity.SystemSetting;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.RewardBadge;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.BadgeRepository;
import com.example.aichinese.repository.LearningCategoryRepository;
import com.example.aichinese.repository.RoleRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.service.AuthService;
import com.example.aichinese.service.PlatformSettingsService;
import com.example.aichinese.service.PlatformSettingsService.SettingDefinition;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.account.AccountGuards;
import com.example.aichinese.service.learn.HintPolicyService;
import com.example.aichinese.util.LanguageCodes;
import com.example.aichinese.util.TextUtils;

import jakarta.validation.Validator;
import lombok.RequiredArgsConstructor;

/**
 * Reference data every installation needs, in every profile: the roles, the class themes, the badges, the platform
 * settings' defaults and, when configured, the default admin. Rows are only added when missing (a badge row is kept
 * aligned with {@link RewardBadge}), so the seeder runs safely on every start against a persistent database.
 */
@Component
@Order(0)
@RequiredArgsConstructor
public class DataSeeder implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(DataSeeder.class);
    /** Class themes (the "topics" of the class catalogue API): one for each reason to learn that the setup offers. */
    private static final List<String> LEARNING_CATEGORIES = Arrays.stream(PlanReason.values())
            .map(PlanReason::classTheme).filter(Objects::nonNull).toList();

    private static final int MIN_ADMIN_PASSWORD_LENGTH = 8;
    private static final String DEFAULT_ADMIN_MARKER = "default_admin_created:";
    private static final Set<String> DISALLOWED_PROD_PASSWORDS = Set.of(
            "choose-a-strong-1",
            "demostudent123!",
            "e2e-admin-pass-2026",
            "e2e-student-pass-2026",
            "password123!",
            "admin123!",
            "admin@123");

    private final RoleRepository roleRepository;
    private final LearningCategoryRepository learningCategoryRepository;
    private final BadgeRepository badgeRepository;
    private final SystemSettingRepository systemSettingRepository;
    private final UserRepository userRepository;
    private final AuthService authService;
    private final Environment environment;
    private final Validator validator;

    @Value("${app.bootstrap-admin.email:}")
    private String defaultAdminEmail;

    @Value("${app.bootstrap-admin.password:}")
    private String defaultAdminPassword;

    @Override
    @Transactional
    public void run(String... args) {
        systemSettingRepository.lockForSeeding();
        seedRoles();
        seedLearningCategories();
        seedBadges();
        seedSystemSettings();
        seedDefaultAdmin();
    }

    private void seedRoles() {
        for (RoleName name : RoleName.values()) {
            if (roleRepository.findByName(name).isEmpty()) {
                Role role = new Role();
                role.setName(name);
                roleRepository.save(role);
            }
        }
    }

    private void seedLearningCategories() {
        for (int i = 0; i < LEARNING_CATEGORIES.size(); i++) {
            String name = LEARNING_CATEGORIES.get(i);
            if (learningCategoryRepository.findByName(name).isEmpty()) {
                LearningCategory category = new LearningCategory();
                category.setName(name);
                category.setSortOrder(i + 1);
                learningCategoryRepository.save(category);
            }
        }
    }

    /** Exactly the badges the reward service awards; a stored row is kept aligned with RewardBadge (the earning rule). */
    private void seedBadges() {
        for (RewardBadge seed : RewardBadge.values()) {
            Badge badge = badgeRepository.findByName(seed.badgeName()).orElseGet(Badge::new);
            badge.setName(seed.badgeName());
            badge.setDescription(seed.description());
            badge.setIconKey(seed.iconKey());
            badge.setActive(true);
            badgeRepository.save(badge);
        }
    }

    private void seedSystemSettings() {
        for (SettingDefinition definition : PlatformSettingsService.SETTING_DEFINITIONS) {
            if (!systemSettingRepository.existsBySettingKey(definition.key())) {
                systemSettingRepository.save(definition.newSetting());
            }
        }
        if (!systemSettingRepository.existsBySettingKey(HintPolicyService.POLICY_KEY)) {
            systemSettingRepository.save(HintPolicyService.defaultSetting());
        }
    }

    /** A normalized login address, or null when bootstrap credentials are absent. */
    private String validateAdminCredentials() {
        boolean emailBlank = defaultAdminEmail == null || defaultAdminEmail.isBlank();
        boolean passwordBlank = defaultAdminPassword == null || defaultAdminPassword.isBlank();
        if (emailBlank && passwordBlank) {
            log.warn("Default admin credentials are not configured. Skipping default admin creation safely.");
            return null;
        }
        if (emailBlank || passwordBlank) {
            throw new IllegalStateException(
                    "Both DEFAULT_ADMIN_EMAIL and DEFAULT_ADMIN_PASSWORD must be configured together.");
        }
        String normalizedEmail = TextUtils.normalizeEmail(defaultAdminEmail);
        if (!validator.validateValue(LoginRequest.class, "email", normalizedEmail).isEmpty()
                || normalizedEmail.endsWith(AccountGuards.DELETED_ACCOUNT_DOMAIN)) {
            throw new IllegalStateException(
                    "DEFAULT_ADMIN_EMAIL must be a valid non-reserved email address of at most 150 characters.");
        }
        requireLoginPassword(validator, "DEFAULT_ADMIN_PASSWORD", defaultAdminPassword);
        String strippedPassword = TextUtils.stripFormSpaces(defaultAdminPassword);
        if (ProductionProfiles.isActive(environment)
                && (ProductionProfiles.isPlaceholder(strippedPassword)
                        || DISALLOWED_PROD_PASSWORDS.contains(strippedPassword.toLowerCase(Locale.ROOT))
                        || strippedPassword.length() < MIN_ADMIN_PASSWORD_LENGTH)) {
            throw new IllegalStateException(
                    "DEFAULT_ADMIN_PASSWORD must be at least " + MIN_ADMIN_PASSWORD_LENGTH
                            + " characters and not a placeholder or demo value when the prod profile is active.");
        }
        return normalizedEmail;
    }

    private void seedDefaultAdmin() {
        String normalizedEmail = validateAdminCredentials();
        if (normalizedEmail == null) {
            return;
        }
        // Created once per configured address. The admin may have moved to another e-mail address and password since,
        // and a restart must not bring the first ones back as a second admin.
        String marker = DEFAULT_ADMIN_MARKER + SecureTokens.sha256Hex(normalizedEmail);
        if (systemSettingRepository.existsBySettingKey(marker)) {
            return;
        }
        Optional<User> owner = userRepository.findByEmailWithRoles(normalizedEmail);
        if (owner.isPresent()
                && owner.get().getRoles().stream().noneMatch(role -> role.getName() == RoleName.ADMIN)) {
            log.warn("DEFAULT_ADMIN_EMAIL belongs to an account that is not an administrator. No admin was created.");
            return;
        }
        // A database from before the markers already has its first admin, whatever address that account has now.
        boolean existingInstallation = owner.isEmpty()
                && !systemSettingRepository.existsBySettingKeyStartingWith(DEFAULT_ADMIN_MARKER)
                && !userRepository.findActiveIdsByRoleName(RoleName.ADMIN).isEmpty();
        SystemSetting created = new SystemSetting();
        created.setSettingKey(marker);
        created.setSettingValue("created");
        systemSettingRepository.save(created);
        if (owner.isPresent()) {
            return;
        }
        if (existingInstallation) {
            log.info("This platform already has an administrator, so no default admin was created."
                    + " An administrator can invite others on the Users page.");
            return;
        }

        User admin = authService.createAccount(
                "Platform Administrator", normalizedEmail, defaultAdminPassword, LanguageCodes.ENGLISH, RoleName.ADMIN);
        admin.setEmailVerifiedAt(LocalDateTime.now());
        log.info("Default admin account created.");
    }

    /** Check seed credentials against the sign-in form before hashing or writing any account. */
    static void requireLoginPassword(Validator validator, String setting, String password) {
        if (!validator.validateValue(LoginRequest.class, "password", password).isEmpty()) {
            throw new IllegalStateException(setting + " must be valid, non-blank UTF-8 of at most "
                    + MaxUtf8Bytes.BCRYPT_MAX_PASSWORD_BYTES + " bytes.");
        }
    }
}
