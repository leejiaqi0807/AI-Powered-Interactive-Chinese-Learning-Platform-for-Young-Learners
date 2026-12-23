package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.config.seed.DataSeeder;
import com.example.aichinese.entity.Role;
import com.example.aichinese.entity.SystemSetting;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.ConcurrentTransactions;

/**
 * Pins the {@code DataSeeder} contract when the bootstrap-admin env vars are configured: a default admin user is
 * provisioned with the ADMIN role, verified email timestamp, and the supplied credentials.
 */
class DataSeederDefaultAdminTests extends ApiIntegrationTest {

    @Autowired
    private PasswordEncoder passwordEncoder;

    @Autowired
    private DataSeeder seeder;

    @Autowired
    private SystemSettingRepository settings;

    @Autowired
    private TransactionTemplate transactions;

    @Test
    void shouldCreateDefaultAdminWhenEnvironmentVariablesAreProvided() {
        User admin = user(ADMIN_EMAIL);

        assertThat(admin.getDisplayName()).isEqualTo("Platform Administrator");
        assertThat(admin.getEmailVerifiedAt()).isNotNull();
        assertThat(passwordEncoder.matches(ADMIN_PASSWORD, admin.getPasswordHash())).isTrue();
        assertThat(admin.getRoles())
                .extracting(Role::getName)
                .contains(RoleName.ADMIN);
    }

    /** The first address and password are gone once the admin has replaced them, also after a restart. */
    @Test
    void aRestartDoesNotBringBackTheAdminWhoseAddressChanged() {
        long admins = jdbc.queryForObject("select count(*) from user_roles", Long.class);
        jdbc.update("update users set email = 'moved-admin@example.com' where email = ?", ADMIN_EMAIL);
        try {
            seeder.run();
            assertThat(userRepository.existsByEmailIgnoreCase(ADMIN_EMAIL)).isFalse();
            assertThat(jdbc.queryForObject("select count(*) from user_roles", Long.class)).isEqualTo(admins);
        } finally {
            jdbc.update("update users set email = ? where email = 'moved-admin@example.com'", ADMIN_EMAIL);
        }
    }

    /** The same for a database whose first admin was made, and moved, before the marker existed. */
    @Test
    void anUpgradedDatabaseKeepsTheAdminItHas() {
        String markers = "setting_key like 'default\\_admin\\_created:%'";
        jdbc.update("delete from system_settings where " + markers);
        jdbc.update("update users set email = 'moved-admin@example.com' where email = ?", ADMIN_EMAIL);
        try {
            seeder.run();
            assertThat(userRepository.existsByEmailIgnoreCase(ADMIN_EMAIL)).isFalse();
            assertThat(jdbc.queryForObject("select count(*) from system_settings where " + markers, Long.class)).isOne();
        } finally {
            jdbc.update("update users set email = ? where email = 'moved-admin@example.com'", ADMIN_EMAIL);
        }
    }

    /** A learner's account at that address neither becomes an admin nor counts as the one that was created. */
    @Test
    void aLearnerAtTheConfiguredAddressIsLeftAlone() throws Exception {
        String learner = uniqueEmail("seed-learner");
        api.registerStudent(learner);
        jdbc.update("delete from system_settings where setting_key like 'default\\_admin\\_created:%'");
        jdbc.update("update users set email = 'moved-admin@example.com' where email = ?", ADMIN_EMAIL);
        jdbc.update("update users set email = ? where email = ?", ADMIN_EMAIL, learner);
        try {
            seeder.run();
            assertThat(jdbc.queryForObject("select count(*) from system_settings"
                    + " where setting_key like 'default\\_admin\\_created:%'", Long.class)).isZero();
            assertThat(jdbc.queryForObject("select count(*) from user_roles r join users u on u.id = r.user_id"
                    + " where u.email = ?", Long.class, ADMIN_EMAIL)).isOne();
        } finally {
            jdbc.update("update users set email = ? where email = ?", learner, ADMIN_EMAIL);
            jdbc.update("update users set email = ? where email = 'moved-admin@example.com'", ADMIN_EMAIL);
            seeder.run();
        }
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aConcurrentStartupSeesOnlyCommittedSeedData(boolean commit) throws Exception {
        String marker = "test_concurrent_seed_" + commit;
        try {
            if (commit) {
                // Exercise the very first boot, when neither instance can lock an existing row.
                jdbc.update("delete from system_settings where setting_key = 'startup_seed_lock'");
            }
            Boolean visible = ConcurrentTransactions.withRowLock(jdbc, "system_settings",
                    pause -> transactions.executeWithoutResult(status -> {
                        settings.lockForSeeding();
                        SystemSetting setting = new SystemSetting();
                        setting.setSettingKey(marker);
                        setting.setSettingValue("seeded");
                        settings.saveAndFlush(setting);
                        pause.run();
                        if (!commit) {
                            status.setRollbackOnly();
                        }
                    }),
                    () -> transactions.execute(status -> {
                        seeder.run();
                        return settings.existsBySettingKey(marker);
                    }));

            assertThat(visible).isEqualTo(commit);
        } finally {
            jdbc.update("delete from system_settings where setting_key = ?", marker);
        }
    }
}
