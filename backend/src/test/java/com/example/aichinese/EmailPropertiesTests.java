package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.EmailProperties;

/**
 * Unit coverage for {@code EmailProperties} - pins the
 * {@code resolveFrom} fallback chain (configured From to SMTP username),
 * trimming behaviour, and the password-reset URL contract.
 */
class EmailPropertiesTests {

    private static final String FALLBACK_FROM = "fallback@example.com";
    private static final String FROM_ADDRESS = "no-reply@example.com";
    private static final String PASSWORD_RESET_BASE_URL = "https://example.com/reset-password";
    private static final String LINE_BREAK_ERROR = "line breaks";
    private static final String PASSWORD_RESET_BASE_URL_ERROR = "Password reset base URL";

    @Test
    void resolvesTrimmedFromAndPasswordResetBaseUrl() {
        EmailProperties properties = properties("  " + FROM_ADDRESS + "  ", "  " + PASSWORD_RESET_BASE_URL + "  ");

        assertThat(properties.resolveFrom(FALLBACK_FROM)).isEqualTo(FROM_ADDRESS);
        assertThat(properties.resolvePasswordResetBaseUri().toString()).isEqualTo(PASSWORD_RESET_BASE_URL);
        assertThat(properties("  ", null).resolveFrom("  " + FALLBACK_FROM + "  ")).isEqualTo(FALLBACK_FROM);
        assertThat(properties(null, null).resolveFrom("  ")).isEqualTo("no-reply@example.com");
    }

    @Test
    void normalizesTrailingAndDoubleSlashesWhenBuildingFrontendLinks() {
        EmailProperties trailingSlash = properties(FROM_ADDRESS, "https://app.example.com/reset-password/");
        assertThat(trailingSlash.resolveFrontendUrl("confirm-email"))
                .isEqualTo("https://app.example.com/confirm-email");
        assertThat(trailingSlash.resolveFrontendUrl("admin/ai"))
                .isEqualTo("https://app.example.com/admin/ai");

        EmailProperties nested = properties(FROM_ADDRESS, "https://app.example.com/a%20b//reset-password/?token=old#form");
        assertThat(nested.resolveFrontendUrl("help#contact")).isEqualTo("https://app.example.com/a%20b/help#contact");
        assertThat(nested.resolveFrontendUrl("/student/support?request=1042"))
                .isEqualTo("https://app.example.com/a%20b/student/support?request=1042");

        EmailProperties doubleSlash = properties(FROM_ADDRESS, "https://app.example.com//reset-password");
        assertThat(doubleSlash.passwordPageLink("token", "abc123"))
                .isEqualTo("https://app.example.com/reset-password?token=abc123");
        assertThat(doubleSlash.resolveFrontendUrl("confirm-email"))
                .isEqualTo("https://app.example.com/confirm-email");

        EmailProperties rootOrigin = properties(FROM_ADDRESS, "https://app.example.com");
        assertThat(rootOrigin.resolveFrontendUrl("confirm-email"))
                .isEqualTo("https://app.example.com/confirm-email");
        assertThat(rootOrigin.resolveFrontendUrl("admin/ai"))
                .isEqualTo("https://app.example.com/admin/ai");
    }

    @Test
    void passwordPageLinksPreserveTheConfiguredRouteAndReplaceOnlyTheAccountTokens() {
        EmailProperties properties = properties(FROM_ADDRESS,
                "https://example.com/portal/password?campaign=spring%20term&invite=old&%69nvite=old&tok%65n=old&token=old#form");

        assertThat(properties.passwordPageLink("token", "abc123"))
                .isEqualTo("https://example.com/portal/password?campaign=spring%20term&token=abc123#form");
        assertThat(properties.passwordPageLink("invite", "def456"))
                .isEqualTo("https://example.com/portal/password?campaign=spring%20term&invite=def456#form");
    }

    @Test
    void rejectsHeaderLineBreaksInConfiguredOrFallbackFromAddress() {
        assertInvalidFromAddress("safe@example.com\r\nBcc: attacker@example.com", FALLBACK_FROM);

        assertInvalidFromAddress(null, FALLBACK_FROM + "\nBcc: attacker@example.com");
    }

    @Test
    void rejectsNonHttpPasswordResetBaseUrl() {
        assertInvalidPasswordResetBaseUrl("javascript:alert(1)");

        assertInvalidPasswordResetBaseUrl("ftp://example.com/reset");
    }

    private static void assertInvalidFromAddress(String configuredFrom, String fallbackFrom) {
        assertThatThrownBy(() -> properties(configuredFrom, null).resolveFrom(fallbackFrom))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining(LINE_BREAK_ERROR);
    }

    private static void assertInvalidPasswordResetBaseUrl(String passwordResetBaseUrl) {
        assertThatThrownBy(() -> properties(FROM_ADDRESS, passwordResetBaseUrl).resolvePasswordResetBaseUri().toString())
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining(PASSWORD_RESET_BASE_URL_ERROR);
    }

    private static EmailProperties properties(String fromAddress, String passwordResetBaseUrl) {
        return new EmailProperties(true, fromAddress, passwordResetBaseUrl);
    }
}
