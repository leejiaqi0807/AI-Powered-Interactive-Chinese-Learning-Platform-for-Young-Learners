package com.example.aichinese.dto.auth;

import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.util.TextUtils.normalizeEmail;

import com.example.aichinese.dto.RequiredEmail;

import jakarta.validation.constraints.NotBlank;

public record LoginRequest(
        @RequiredEmail String email,
        @NotBlank(message = "Password is required")
        @MaxUtf8Bytes
        String password,
        /** "Keep me signed in": a persistent refresh cookie; otherwise it ends with the browser session (default true). */
        Boolean keepSignedIn,
        @jakarta.validation.constraints.Size(max = 6) String otp) {

    public LoginRequest(String email, String password, Boolean keepSignedIn) {
        this(email, password, keepSignedIn, null);
    }

    public LoginRequest {
        email = normalizeEmail(email);
        keepSignedIn = keepSignedIn == null || keepSignedIn;
    }

    @Override
    public String toString() {
        return "LoginRequest[email=" + redactValue(email) + ", password=" + redactValue(password)
                + ", keepSignedIn=" + keepSignedIn + "]";
    }
}
