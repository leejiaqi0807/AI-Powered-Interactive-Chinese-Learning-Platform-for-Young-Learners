package com.example.aichinese.service.ai;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import com.example.aichinese.config.SecurityProperties;

/**
 * Encrypts the AI provider secrets an admin saves (API keys, the Tencent SecretKey) for the {@code ai_feature_configs}
 * table: AES-256-GCM with a random 96-bit IV per value, stored as {@code v1:} + base64(iv ‖ ciphertext ‖ tag). The key
 * is derived with HKDF-SHA256 from the JWT secret ({@code app.security.jwt.secret}, info
 * {@value #KEY_INFO}), so no new configuration is needed; changing JWT_SECRET makes the saved secrets unreadable
 * ({@link #decrypt} answers null) until an admin enters them again.
 */
@Component
public class AiCredentialCipher {

    static final String PREFIX = "v1:";
    private static final String KEY_INFO = "mandarinspark-ai-credentials";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final String HMAC = "HmacSHA256";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int KEY_BYTES = 32;

    private final SecretKeySpec key;
    private final SecureRandom random = new SecureRandom();

    @Autowired
    public AiCredentialCipher(SecurityProperties securityProperties) {
        this(securityProperties.secret());
    }

    AiCredentialCipher(String jwtSecret) {
        this.key = new SecretKeySpec(hkdfSha256(jwtSecret.getBytes(StandardCharsets.UTF_8),
                KEY_INFO.getBytes(StandardCharsets.UTF_8)), "AES");
    }

    public String encrypt(String plaintext) {
        try {
            byte[] iv = new byte[IV_BYTES];
            random.nextBytes(iv);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            byte[] sealed = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            return PREFIX + Base64.getEncoder().encodeToString(
                    ByteBuffer.allocate(iv.length + sealed.length).put(iv).put(sealed).array());
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException("AES-GCM is unavailable.", impossible);
        }
    }

    /** The saved secret, or null when there is none or it cannot be read (sealed under another JWT secret, or damaged). */
    public String decrypt(String stored) {
        if (stored == null || !stored.startsWith(PREFIX)) {
            return null;
        }
        try {
            byte[] raw = Base64.getDecoder().decode(stored.substring(PREFIX.length()));
            if (raw.length <= IV_BYTES + TAG_BITS / 8) {
                return null;
            }
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, raw, 0, IV_BYTES));
            return new String(cipher.doFinal(raw, IV_BYTES, raw.length - IV_BYTES), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IllegalArgumentException unreadable) {
            return null;
        }
    }

    /** RFC 5869 HKDF-SHA256 with an all-zero salt, expanded to one 32-byte block. */
    static byte[] hkdfSha256(byte[] inputKeyMaterial, byte[] info) {
        try {
            Mac extract = Mac.getInstance(HMAC);
            extract.init(new SecretKeySpec(new byte[KEY_BYTES], HMAC));
            byte[] pseudoRandomKey = extract.doFinal(inputKeyMaterial);
            Mac expand = Mac.getInstance(HMAC);
            expand.init(new SecretKeySpec(pseudoRandomKey, HMAC));
            expand.update(info);
            expand.update((byte) 1);
            return expand.doFinal();
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException("HMAC-SHA256 is unavailable.", impossible);
        }
    }

    @Override
    public String toString() {
        return "AiCredentialCipher";
    }
}
