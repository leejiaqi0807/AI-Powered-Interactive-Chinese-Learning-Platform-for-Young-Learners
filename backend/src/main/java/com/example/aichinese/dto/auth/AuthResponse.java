package com.example.aichinese.dto.auth;

import static com.example.aichinese.dto.DtoNormalization.redactValue;

public record AuthResponse(String token) {

    @Override
    public String toString() {
        return "AuthResponse[token=" + redactValue(token) + "]";
    }
}
