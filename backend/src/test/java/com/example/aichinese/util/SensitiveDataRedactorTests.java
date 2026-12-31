package com.example.aichinese.util;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeout;

import java.time.Duration;

import org.junit.jupiter.api.Test;

class SensitiveDataRedactorTests {
    @Test
    void masksRecoveryListsAcrossStructuredAndPlainDiagnostics() {
        String first = java.util.UUID.randomUUID().toString();
        String second = java.util.UUID.randomUUID().toString();
        String array = "[\"" + first + "\",\"" + second + "\"]";
        String body = "{\"recoveryCodes\":" + array + "}";
        for (String sample : java.util.List.of(body, body.replace("\"", "\\\""),
                "{\"recovery_codes\":" + array + "}", "{'recoveryCodes':" + array + "}",
                "recoveryCodes=" + array, "recoveryCodes=[" + first + ", " + second + "]",
                "recovery-codes=" + array.substring(0, array.length() - 1))) {
            String safe = SensitiveDataRedactor.redactText(sample);
            org.junit.jupiter.api.Assertions.assertFalse(safe.contains(first) || safe.contains(second));
        }
        assertThat(SensitiveDataRedactor.redactText("recoveryCodes=[] event=ADMIN_NEW_DEVICE"))
                .isEqualTo("recoveryCodes=[] event=ADMIN_NEW_DEVICE");
    }

    @Test
    void doesNotLogVerificationMaterial() {
        String value = com.example.aichinese.service.SecureTokens.newRawToken();
        for (String name : java.util.List.of("manualKey", "otp", "permit", "recoveryCode", "enrollmentToken")) {
            org.junit.jupiter.api.Assertions.assertFalse(SensitiveDataRedactor.redactText(
                    "{\"" + name + "\":\"" + value + "\"}").contains(value));
        }
        org.junit.jupiter.api.Assertions.assertFalse(SensitiveDataRedactor.redactText(
                "{\"recoveryCodes\":[\"" + value + "\"]}").contains(value));
    }


    private static final String TEXT_REDACTED = SensitiveDataRedactor.REDACTED;
    private static final String EMAIL = "learner@example.com";
    private static final String STANDALONE_EMAIL = "standalone@example.com";
    private static final String ACCESS_TOKEN = "access-token";
    private static final String PASSWORD = "Secret123";
    private static final String RAW_TOKEN = "raw-token";
    private static final String CLIENT_SECRET = "client-secret-value";
    private static final String API_KEY = "sk-live";
    private static final String RAW_BEARER = "raw-bearer";
    private static final String RESET_PASSWORD_URL =
            "https://learn.example/reset-password?token=" + RAW_TOKEN + "&safe=true";
    private static final String RIGHT_TO_LEFT_OVERRIDE = "\u202E";

    @Test
    void redactsLevelCheckTokensAndRefreshCredentialsInDiagnostics() {
        String text = """
                {"runToken":"signed-answers","rawRefreshToken":"original","refreshTokenHash":"stored"}
                run_token=signed-run&step=2 rawToken=raw-secret
                """;
        assertThat(SensitiveDataRedactor.redactText(text))
                .contains("run_token=" + TEXT_REDACTED + "&step=2")
                .doesNotContain("signed-answers", "original", "stored", "signed-run", "raw-secret");
    }

    @Test
    void redactsHintSignaturesAndSignedPronunciationParameters() {
        String text = """
                {"runSignature":"signed-hint","runStartedAt":123}
                ?ref_text=%E4%BD%A0%E5%A5%BD&secretid=provider-id&signature=signed%2Bvalue%3D&rec_mode=1
                """;
        assertThat(SensitiveDataRedactor.redactText(text))
                .contains("\"runSignature\":\"" + TEXT_REDACTED + "\",\"runStartedAt\":123",
                        "ref_text=" + TEXT_REDACTED + "&secretid=" + TEXT_REDACTED,
                        "signature=" + TEXT_REDACTED + "&rec_mode=1")
                .doesNotContain("signed-hint", "%E4%BD%A0", "provider-id", "signed%2Bvalue");
    }

    @Test
    void removesStoredMailboxSpellingsFromDiagnosticText() {
        assertThat(SensitiveDataRedactor.redactText("Delivery to \"mei..li@school\"@localhost or o'neil@school."))
                .isEqualTo("Delivery to " + TEXT_REDACTED + " or " + TEXT_REDACTED + ".");
    }

    @Test
    void theWordsBearerTokensAreNotACredentialButABearerValueIs() {
        String redacted = SensitiveDataRedactor.redactText(
                "User signed out and invalidated existing bearer tokens. Header was Bearer " + RAW_BEARER);

        assertThat(redacted)
                .startsWith("User signed out and invalidated existing bearer tokens.")
                .doesNotContain(RAW_BEARER);
    }

    @Test
    void redactTextCoversSecretsEmailsBearerTokensAndLayoutControl() {
        String value = """
                email=%s Authorization: Bearer %s password=%s
                resetLink=%s
                client_secret=%s {"apiKey":"%s"} %s %s
                """.formatted(
                EMAIL,
                ACCESS_TOKEN,
                PASSWORD,
                RESET_PASSWORD_URL,
                CLIENT_SECRET,
                API_KEY,
                STANDALONE_EMAIL,
                RIGHT_TO_LEFT_OVERRIDE);

        String redacted = SensitiveDataRedactor.redactText(value);

        assertThat(redacted)
                .contains("email=" + TEXT_REDACTED, "Authorization: " + TEXT_REDACTED,
                        "password=" + TEXT_REDACTED, "resetLink=" + TEXT_REDACTED,
                        "client_secret=" + TEXT_REDACTED, "\"apiKey\":\"" + TEXT_REDACTED + "\"")
                .doesNotContain(EMAIL, ACCESS_TOKEN, PASSWORD, RAW_TOKEN, CLIENT_SECRET, API_KEY,
                        STANDALONE_EMAIL, RIGHT_TO_LEFT_OVERRIDE);
    }

    @Test
    void redactTextPreservesSafeQueryParametersWhenOnlyOneParameterIsSensitive() {
        String redacted = SensitiveDataRedactor.redactText(RESET_PASSWORD_URL);

        assertThat(redacted)
                .contains("token=" + TEXT_REDACTED)
                .contains("safe=true")
                .doesNotContain(RAW_TOKEN);
    }

    @Test
    void redactTextCoversPrefixedJsonTokensApostrophesInJsonSecretsAndQuotedAssignments() {
        String value = """
                {"access_token":"eyJ-secret","refreshToken":"rt-secret","authorization":"Basic dXNlcjpwYXNz","password":"don't-leak"}
                password="QuotedSecret123" api_key='sk-quoted-live'
                """;

        String redacted = SensitiveDataRedactor.redactText(value);

        assertThat(redacted)
                .contains("\"access_token\":\"" + TEXT_REDACTED + "\"",
                        "\"refreshToken\":\"" + TEXT_REDACTED + "\"",
                        "\"authorization\":\"" + TEXT_REDACTED + "\"",
                        "\"password\":\"" + TEXT_REDACTED + "\"",
                        "password=" + TEXT_REDACTED,
                        "api_key=" + TEXT_REDACTED)
                .doesNotContain("eyJ-secret", "rt-secret", "dXNlcjpwYXNz", "don't-leak",
                        "QuotedSecret123", "sk-quoted-live");
    }

    @Test
    void redactTextCoversMultilineQuotedSecretsNonBearerAuthSchemesAndUnclosedQuotesLinearly() {
        String multiline = "password=\"secret1\nsecret2\" Authorization: Basic dXNlcjpwYXNz Authorization: ApiKey sk-secret-99";
        String redacted = SensitiveDataRedactor.redactText(multiline);
        assertThat(redacted)
                .contains("password=" + TEXT_REDACTED, "Authorization: " + TEXT_REDACTED)
                .doesNotContain("secret1", "secret2", "dXNlcjpwYXNz", "sk-secret-99");

        // Unclosed/truncated quoted secrets must still be redacted instead of leaking verbatim.
        assertThat(SensitiveDataRedactor.redactText("password=\"Secret123"))
                .isEqualTo("password=" + TEXT_REDACTED);
        assertThat(SensitiveDataRedactor.redactText("{\"access_token\":\"eyJhbGci.truncated"))
                .contains("\"access_token\":\"" + TEXT_REDACTED + "\"")
                .doesNotContain("eyJhbGci.truncated");
        assertThat(SensitiveDataRedactor.redactText("Authorization: \"Bearer eyJ.payload.sig"))
                .isEqualTo("Authorization: " + TEXT_REDACTED);

        // Unclosed quote followed by many backslashes must finish in linear time without backtracking stall.
        assertThat(redactQuickly("password=\"" + "\\".repeat(1000))).isEqualTo("password=" + TEXT_REDACTED);
    }

    @Test
    void emptyTextStaysAsItIsAndLoneControlCharactersBecomeSpaces() {
        assertThat(SensitiveDataRedactor.redactText(null)).isNull();
        assertThat(SensitiveDataRedactor.redactText("")).isEmpty();
        // Whitespace-only ASCII control characters must still be stripped rather than bypassed by isBlank().
        assertThat(SensitiveDataRedactor.redactText("\u000B\f\u001F")).isEqualTo("   ");
    }

    @Test
    void redactTextCoversCompoundCredentialKeysCookiesAndFinishesLinearlyOnAdversarialEmailInputs() {
        String value = """
                {"currentPassword":"OldSecret1","newPassword":"NewSecret2","confirmPassword":"NewSecret2","secretKey":"tc-key","secretId":"tc-id","x-api-key":"sk-hdr"}
                currentPassword=OldSecret1 secretKey=tc-key
                Cookie: mandarin_spark_refresh=rt-cookie-123; theme=light
                Set-Cookie: mandarin_spark_refresh=rt-cookie-456; HttpOnly; Path=/
                """;
        String redacted = SensitiveDataRedactor.redactText(value);
        assertThat(redacted)
                .doesNotContain("OldSecret1", "NewSecret2", "tc-key", "tc-id", "sk-hdr",
                        "rt-cookie-123", "rt-cookie-456")
                .contains("\"currentPassword\":\"" + TEXT_REDACTED + "\"",
                        "\"secretKey\":\"" + TEXT_REDACTED + "\"",
                        "\"x-api-key\":\"" + TEXT_REDACTED + "\"",
                        "Cookie: " + TEXT_REDACTED,
                        "Set-Cookie: " + TEXT_REDACTED);
        assertThat(SensitiveDataRedactor.redactText(
                "sessionId=sess-123 jsessionid=JS-999 passwordHash=$2a$10$abc tokenHash=deadbeef"))
                .doesNotContain("sess-123", "JS-999", "$2a$10$abc", "deadbeef")
                .contains("sessionId=" + TEXT_REDACTED, "jsessionid=" + TEXT_REDACTED,
                        "passwordHash=" + TEXT_REDACTED, "tokenHash=" + TEXT_REDACTED);

        assertThat(redactQuickly(".a".repeat(15_000))).hasSize(30_000);
        assertThat(redactQuickly("a@" + "a.".repeat(15_000) + "!")).hasSize(30_003);
    }

    @Test
    void redactTextCoversDigestHmacHeadersQuotedCookiesNumericAndEscapedJsonSecrets() {
        String value = """
                Authorization: Digest username="alice", nonce="n123", response="deadbeef"
                Authorization: TC3-HMAC-SHA256 Credential=akid/2026, Signature=sigsecret99
                Cookie: "theme"=light; mandarin_spark_refresh=rt-trailing-cookie
                {"passcode": 123456}
                {\\"password\\":\\"EscapedSecret42\\"}
                """;
        String redacted = SensitiveDataRedactor.redactText(value);
        assertThat(redacted)
                .doesNotContain("n123", "deadbeef", "sigsecret99", "rt-trailing-cookie", "123456", "EscapedSecret42")
                .contains("Authorization: " + TEXT_REDACTED, "Cookie: " + TEXT_REDACTED,
                        "\"passcode\": \"" + TEXT_REDACTED + "\"",
                        "{\\\"password\\\":\\\"" + TEXT_REDACTED + "\\\"}");
    }

    @Test
    void numericCredentialsInNestedJsonKeepTheirEscapingAndLeaveNearbyNumbersAlone() {
        String value = "{\"detail\":\"{\\\"passcode\\\":123456,\\\"retry\\\":3}\",\"secretId\":1.23E+45}";
        assertThat(SensitiveDataRedactor.redactText(value))
                .isEqualTo("{\"detail\":\"{\\\"passcode\\\":\\\"[REDACTED]\\\",\\\"retry\\\":3}\",\"secretId\":\"[REDACTED]\"}");
    }

    @Test
    void redactTextPreservesEscapedJsonAndCoversInnerQuotesAndTrailingBackslashes() {
        String withInnerQuote = "{\\\"password\\\":\\\"abc\\\\\\\"def\\\",\\\"safe\\\":\\\"ok\\\"}";
        assertThat(SensitiveDataRedactor.redactText(withInnerQuote))
                .isEqualTo("{\\\"password\\\":\\\"" + TEXT_REDACTED + "\\\",\\\"safe\\\":\\\"ok\\\"}");

        String withTrailingBackslash = "{\\\"apiKey\\\":\\\"secret\\\\\\\\\\\",\\\"safe\\\":\\\"keep\\\"}";
        assertThat(SensitiveDataRedactor.redactText(withTrailingBackslash))
                .isEqualTo("{\\\"apiKey\\\":\\\"" + TEXT_REDACTED + "\\\",\\\"safe\\\":\\\"keep\\\"}");

        // Adversarial unclosed escaped JSON value must finish in linear time.
        assertThat(redactQuickly("{\\\"password\\\":\\\"" + "\\".repeat(1000))).contains(TEXT_REDACTED);
    }

    @Test
    void redactTextCoversBracketedAuthorizationHeadersAndInviteOrConfirmationLinks() {
        String value = """
                HttpHeaders Authorization=[Bearer eyJ-bracketed-secret], X-Test=[ok]
                https://learn.example/admin-invite?invite=inv-secret-99&lang=en
                inviteLink=https://learn.example/accept?invite=inv-link-secret
                confirmationLink=https://learn.example/confirm-email?token=confirm-secret
                """;
        String redacted = SensitiveDataRedactor.redactText(value);
        assertThat(redacted)
                .doesNotContain("eyJ-bracketed-secret", "inv-secret-99", "inv-link-secret", "confirm-secret")
                .contains("Authorization=" + TEXT_REDACTED, "invite=" + TEXT_REDACTED, "lang=en",
                        "inviteLink=" + TEXT_REDACTED, "confirmationLink=" + TEXT_REDACTED);
    }

    @Test
    void redactTextCoversJsonEscapedQuotedCredentialsAndC1ControlCharacters() {
        String value = """
                {"error":"bad Authorization: \\"Bearer eyJ-top-secret-token\\""}
                {"error":"bad Authorization: \\"Basic dXNlcjpwYXNz\\""}
                {"error":"bad password=\\"MySecret123\\""}
                {"error":"bad resetLink=\\"https://learn.example/reset?token=raw-escaped\\""}
                CSI\u009B31mNEL\u0085text
                """;
        String redacted = SensitiveDataRedactor.redactText(value);
        assertThat(redacted)
                .doesNotContain("eyJ-top-secret-token", "dXNlcjpwYXNz", "MySecret123", "raw-escaped", "\u009B", "\u0085")
                .contains("Authorization: " + TEXT_REDACTED, "password=" + TEXT_REDACTED,
                        "resetLink=" + TEXT_REDACTED, "CSI 31mNEL text");
    }

    /** Redacts a long text made to stall a regular expression that backtracks. */
    private static String redactQuickly(String text) {
        return assertTimeout(Duration.ofSeconds(1), () -> SensitiveDataRedactor.redactText(text));
    }
}
