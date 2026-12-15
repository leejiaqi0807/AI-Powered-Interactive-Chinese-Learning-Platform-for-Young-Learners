package com.example.aichinese.dto.admin;

import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.util.TextUtils.normalizeEmail;

import com.example.aichinese.dto.RequiredEmail;

public record AdminInviteRequest(
        @RequiredEmail String email) {

    public AdminInviteRequest {
        email = normalizeEmail(email);
    }

    @Override
    public String toString() {
        return "AdminInviteRequest[email=" + redactValue(email) + "]";
    }
}
