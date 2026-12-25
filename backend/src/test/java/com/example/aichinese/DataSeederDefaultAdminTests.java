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
import org.springframework.transaction.annotation.Transactional;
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

    private static final String ADMIN_MARKERS = "setting_key like 'default\\_admin\\_created:%'";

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

    @Test
    @Transactional
    void aRestartDoesNotBringBackTheAdminWhoseAddressChanged() {
        var adminIds = userRepository.findActiveIdsByRoleName(RoleName.ADMIN);
        moveAdmin();

        seeder.run();

        assertThat(userRepository.existsByEmailIgnoreCase(ADMIN_EMAIL)).isFalse();
        assertThat(userRepository.findActiveIdsByRoleName(RoleName.ADMIN)).containsExactlyInAnyOrderElementsOf(adminIds);
    }

    @Test
    @Transactional
    void anUpgradedDatabaseKeepsTheAdminItHasAndCreatesOneMarker() {
        jdbc.update("delete from system_settings where " + ADMIN_MARKERS);
        moveAdmin();

        seeder.run();

        assertThat(userRepository.existsByEmailIgnoreCase(ADMIN_EMAIL)).isFalse();
        assertThat(jdbc.queryForObject("select count(*) from system_settings where " + ADMIN_MARKERS, Long.class)).isOne();
    }

    @Test
    @Transactional
    void aLearnerAtTheConfiguredAddressIsLeftAlone() throws Exception {
        jdbc.update("delete from system_settings where " + ADMIN_MARKERS);
        moveAdmin();
        api.registerStudentAccount(ADMIN_EMAIL);

        seeder.run();

        assertThat(jdbc.queryForObject("select count(*) from system_settings where " + ADMIN_MARKERS, Long.class)).isZero();
        assertThat(user(ADMIN_EMAIL).getRoles()).extracting(Role::getName).containsExactly(RoleName.STUDENT);
    }

    private void moveAdmin() {
        assertThat(jdbc.update("update users set email = ? where email = ?", uniqueEmail("moved-admin"), ADMIN_EMAIL))
                .isOne();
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
