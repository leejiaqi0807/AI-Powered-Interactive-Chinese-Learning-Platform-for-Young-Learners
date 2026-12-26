package com.example.aichinese.dto.auth;

import static com.example.aichinese.dto.DtoNormalization.MIN_PASSWORD_CODE_POINTS;
import static com.example.aichinese.dto.DtoNormalization.redactValue;

import org.hibernate.validator.constraints.CodePointLength;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;

/** Authenticated password change (FRAUTH08): the current password is verified first. */
public record ChangePasswordRequest(
        @NotBlank(message = "Current password is required.")
        @MaxUtf8Bytes
        String currentPassword,

        @NotBlank(message = "New password is required.")
        @CodePointLength(min = MIN_PASSWORD_CODE_POINTS, message = "Password must be at least {min} characters.")
        @Schema(minLength = MIN_PASSWORD_CODE_POINTS)
        @MaxUtf8Bytes
        String newPassword,

        @NotBlank(message = "Confirm password is required.")
        @MaxUtf8Bytes
        String confirmPassword) {

    @Override
    public String toString() {
        return "ChangePasswordRequest[currentPassword=" + redactValue(currentPassword)
                + ", newPassword=" + redactValue(newPassword)
                + ", confirmPassword=" + redactValue(confirmPassword) + "]";
    }
}
