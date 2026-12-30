package com.example.aichinese.service.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;

import org.junit.jupiter.api.Test;

/** Saved AI secrets: AES-256-GCM under a key derived from the JWT secret, unreadable under any other secret. */
class AiCredentialCipherTests {

    private final AiCredentialCipher cipher = AiTestSupport.cipher();

    @Test
    void sealsEachValueWithAFreshIvInTheVersionedFormat() {
        String first = cipher.encrypt("sk-test-secret-1234");
        String second = cipher.encrypt("sk-test-secret-1234");

        assertThat(first).startsWith("v1:").isNotEqualTo(second).doesNotContain("sk-test");
        byte[] raw = Base64.getDecoder().decode(first.substring(3));
        // 12-byte IV, the 19 ciphertext bytes, a 16-byte tag.
        assertThat(raw).hasSize(12 + "sk-test-secret-1234".length() + 16);
        assertThat(cipher.decrypt(first)).isEqualTo("sk-test-secret-1234");
        assertThat(cipher.decrypt(second)).isEqualTo("sk-test-secret-1234");
    }

    @Test
    void aChangedJwtSecretOrDamagedValueReadsAsUnreadable() {
        String sealed = cipher.encrypt("sk-test-secret-1234");

        assertThat(cipher.decrypt(AiTestSupport.encryptedUnderAnotherSecret("sk-test-secret-1234"))).isNull();
        byte[] raw = Base64.getDecoder().decode(sealed.substring(3));
        raw[raw.length - 1] ^= 1;
        assertThat(cipher.decrypt("v1:" + Base64.getEncoder().encodeToString(raw))).isNull();
        // Shorter than the IV, the IV alone, and less than a whole tag after it.
        for (int length : List.of(3, 12, 20)) {
            assertThat(cipher.decrypt("v1:" + Base64.getEncoder().encodeToString(Arrays.copyOf(raw, length)))).isNull();
        }
        assertThat(cipher.decrypt("v1:not base64!")).isNull();
        assertThat(cipher.decrypt("v2:" + sealed.substring(3))).isNull();
        assertThat(cipher.decrypt(null)).isNull();
    }

    /** RFC 5869 test case 3 (SHA-256, empty salt and info), first 32 bytes of the output. */
    @Test
    void derivesTheKeyWithHkdfSha256() {
        byte[] ikm = HexFormat.of().parseHex("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b");
        assertThat(HexFormat.of().formatHex(AiCredentialCipher.hkdfSha256(ikm, new byte[0])))
                .isEqualTo("8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d");
    }
}
