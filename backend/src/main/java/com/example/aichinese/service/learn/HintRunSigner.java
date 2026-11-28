package com.example.aichinese.service.learn;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.SecurityProperties;

/**
 * Signs the student, question set, start time and a random run ID together so two tabs can start on the same clock tick
 * without sharing hint allowances.
 */
@Component
class HintRunSigner {

    private static final String KEY_PURPOSE = "MandarinSpark hint run v1";
    private static final int MAX_TOKEN_LENGTH = 36 + 1 + 43; // UUID, dot, Base64URL SHA-256 signature

    private final HmacSigner signer;

    HintRunSigner(SecurityProperties securityProperties) {
        this.signer = HmacSigner.forPurpose(securityProperties, KEY_PURPOSE, "hint runs");
    }

    /** The player returns this opaque token unchanged with each hint request. */
    String sign(Long studentId, String scope, LocalDateTime startedAt) {
        String id = UUID.randomUUID().toString();
        return id + "." + signer.sign(payload(studentId, scope, startedAt, id));
    }

    /**
     * Returns the authenticated run ID for a verified token, {@code null} for a pre-upgrade dotless signature still in
     * flight in an open tab, or rejects malformed/tampered tokens with 400.
     */
    String requireId(Long studentId, String scope, LocalDateTime startedAt, String token) {
        if (startedAt != null && token != null && token.length() <= MAX_TOKEN_LENGTH) {
            int separator = token.indexOf('.');
            if (separator < 0) {
                if (signer.matches(payload(studentId, scope, startedAt, null), token)) {
                    return null;
                }
            } else if (separator > 0) {
                String id = token.substring(0, separator);
                String supplied = token.substring(separator + 1);
                if (signer.matches(payload(studentId, scope, startedAt, id), supplied)) {
                    return id;
                }
            }
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Open the questions again to get a hint.");
    }

    private static String payload(Long studentId, String scope, LocalDateTime startedAt, String id) {
        String base = studentId + "\n" + scope + "\n" + startedAt.format(DateTimeFormatter.ISO_LOCAL_DATE_TIME);
        return id == null ? base : base + "\n" + id;
    }
}
