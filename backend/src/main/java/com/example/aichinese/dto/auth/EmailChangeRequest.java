package com.example.aichinese.dto.auth;

import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.util.TextUtils.normalizeEmail;

import com.example.aichinese.dto.RequiredEmail;

import jakarta.validation.constraints.NotBlank;

/** Asks for an e-mail change; the current password proves it is the account owner. */
public record EmailChangeRequest(
        @RequiredEmail String newEmail,

        @NotBlank(message = "Current password is required.")
        @MaxUtf8Bytes
        String currentPassword) {

    public EmailChangeRequest {
        newEmail = normalizeEmail(newEmail);
    }

    @Override
    public String toString() {
        return "EmailChangeRequest[newEmail=" + redactValue(newEmail)
                + ", currentPassword=" + redactValue(currentPassword) + "]";
    }
}
