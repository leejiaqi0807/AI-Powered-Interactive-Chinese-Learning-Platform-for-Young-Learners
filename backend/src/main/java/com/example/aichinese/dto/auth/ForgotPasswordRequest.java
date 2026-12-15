package com.example.aichinese.dto.auth;

import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.util.TextUtils.normalizeEmail;

import com.example.aichinese.dto.RequiredEmail;

public record ForgotPasswordRequest(
        @RequiredEmail String email) {

    public ForgotPasswordRequest {
        email = normalizeEmail(email);
    }

    @Override
    public String toString() {
        return "ForgotPasswordRequest[email=" + redactValue(email) + "]";
    }
}
