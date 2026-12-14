package com.example.aichinese.dto.account;

import static com.example.aichinese.dto.DtoNormalization.redactValue;

/** The account's address and whether it is confirmed. */
public record EmailConfirmationResponse(String email, boolean confirmed, boolean deliveryAvailable) {

    @Override
    public String toString() {
        return "EmailConfirmationResponse[email=" + redactValue(email) + ", confirmed=" + confirmed + "]";
    }
}
