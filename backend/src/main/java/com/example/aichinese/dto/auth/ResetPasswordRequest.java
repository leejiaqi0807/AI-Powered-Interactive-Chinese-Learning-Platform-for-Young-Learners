package com.example.aichinese.dto.auth;

import static com.example.aichinese.dto.DtoNormalization.MIN_PASSWORD_CODE_POINTS;
import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.dto.DtoNormalization.strip;

import org.hibernate.validator.constraints.CodePointLength;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ResetPasswordRequest(
        @NotBlank(message = "Reset token is required")
        @Size(max = 128, message = "Reset token must be at most 128 characters")
        String token,
        @NotBlank(message = "Password is required")
        @CodePointLength(min = MIN_PASSWORD_CODE_POINTS, message = "Password must be at least {min} characters")
        @MaxUtf8Bytes
        String password,
        @NotBlank(message = "Confirm password is required")
        @MaxUtf8Bytes
        String confirmPassword,
        @Size(max = 6) String otp) {

    public ResetPasswordRequest(String token, String password, String confirmPassword) {
        this(token, password, confirmPassword, null);
    }

    public ResetPasswordRequest {
        token = strip(token);
    }

    @Override
    public String toString() {
        return "ResetPasswordRequest[token=" + redactValue(token)
                + ", password=" + redactValue(password)
                + ", confirmPassword=" + redactValue(confirmPassword) + "]";
    }
}
