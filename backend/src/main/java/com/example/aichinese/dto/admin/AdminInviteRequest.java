package com.example.aichinese.dto.admin;

import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.util.TextUtils.normalizeEmail;

import com.example.aichinese.dto.DtoNormalization;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record AdminInviteRequest(
        @NotBlank(message = "Email is required")
        @Email(regexp = DtoNormalization.SAFE_EMAIL_CHARS_PATTERN, message = "Email format is invalid")
        @Size(max = 150, message = "Email must be at most 150 characters")
        String email) {

    public AdminInviteRequest {
        email = normalizeEmail(email);
    }

    @Override
    public String toString() {
        return "AdminInviteRequest[email=" + redactValue(email) + "]";
    }
}
