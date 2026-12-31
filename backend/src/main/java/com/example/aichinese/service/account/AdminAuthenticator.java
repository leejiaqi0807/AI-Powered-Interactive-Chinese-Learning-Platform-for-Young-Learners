package com.example.aichinese.service.account;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import org.apache.commons.codec.binary.Base32;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.service.SecureTokens;

/** Key material lives outside the database and the application image. Never put secrets into exception text. */
@Component
public final class AdminAuthenticator {
    private static final SecureRandom RANDOM = new SecureRandom();
    private final String directory;
    final boolean required;

    public AdminAuthenticator(@Value("${app.admin.directory:}") String directory,
                              @Value("${app.admin.required:false}") boolean required) {
        this.directory = directory;
        this.required = required;
    }

    boolean configured() {
        return !directory.isBlank();
    }

    // Only a host operator may issue a short-lived, account-specific initial invitation.
    // It cannot replace a registered authenticator or create a session.
    boolean approved(long id, long version, String ticket) {
        if (!configured() || ticket == null || ticket.length() < 32) return false;
        try {
            String[] fields = Path.of(directory, id + ".permit").toFile().isFile()
                    ? Files.readString(Path.of(directory, id + ".permit")).strip().split(" ") : new String[0];
            if (fields.length != 3 || !fields[0].equals(Long.toString(version))) return false;
            long now = Instant.now().getEpochSecond();
            long end = Long.parseLong(fields[1]);
            return end > now && end <= now + 900 && equal(fields[2], SecureTokens.sha256Hex(ticket));
        } catch (IOException | IllegalArgumentException ignored) {
            return false;
        }
    }

    private SecretKeySpec key() throws IOException {
        if (!configured()) throw new IOException();
        byte[] raw = Base64.getDecoder().decode(Files.readString(Path.of(directory, "factor.key")).strip());
        try {
            if (raw.length != 32) throw new IOException();
            return new SecretKeySpec(raw, "AES");
        } finally {
            Arrays.fill(raw, (byte) 0);
        }
    }

    byte[] seed() {
        byte[] bytes = new byte[20];
        RANDOM.nextBytes(bytes);
        return bytes;
    }

    String manualKey(byte[] seed) {
        return Base32.builder().get().encodeToString(seed);
    }

    byte[] seal(long id, byte[] seed, boolean pending) {
        return crypt(id, seed, pending, true);
    }

    byte[] open(long id, byte[] sealed, boolean pending) {
        return crypt(id, sealed, pending, false);
    }

    private byte[] crypt(long id, byte[] input, boolean pending, boolean encrypt) {
        try {
            byte[] nonce = new byte[12];
            if (encrypt) RANDOM.nextBytes(nonce);
            else if (input.length == 48) System.arraycopy(input, 0, nonce, 0, nonce.length);
            else throw new GeneralSecurityException();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(encrypt ? Cipher.ENCRYPT_MODE : Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, nonce));
            cipher.updateAAD(ByteBuffer.allocate(9).putLong(id).put((byte) (pending ? 1 : 0)).array());
            if (!encrypt) return cipher.doFinal(input, nonce.length, input.length - nonce.length);
            return ByteBuffer.allocate(48).put(nonce).put(cipher.doFinal(input)).array();
        } catch (IOException | GeneralSecurityException | IllegalArgumentException ignored) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Authenticator unavailable.");
        }
    }

    static boolean equal(String a, String b) {
        return b != null && MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }

    // RFC 6238, 30 s, six digits. Compare every allowed step, including the replay watermark.
    static long match(byte[] secret, String supplied, long last, long seconds) {
        if (supplied == null || !supplied.matches("[0-9]{6}")) return -1;
        long step = seconds / 30;
        long result = -1;
        try {
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(secret, "HmacSHA1"));
            for (long i = step - 1; i <= step + 1; i++) {
                byte[] hash = mac.doFinal(ByteBuffer.allocate(8).putLong(i).array());
                int offset = hash[hash.length - 1] & 15;
                int code = (ByteBuffer.wrap(hash).getInt(offset) & Integer.MAX_VALUE) % 1_000_000;
                if (equal(String.format(Locale.ROOT, "%06d", code), supplied) && i > last) result = i;
            }
            return result;
        } catch (GeneralSecurityException unavailable) {
            throw new IllegalStateException("Authenticator unavailable.");
        }
    }
}
