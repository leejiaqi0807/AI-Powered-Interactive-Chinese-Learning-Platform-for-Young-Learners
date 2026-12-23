package com.example.aichinese.dto.account;

import static com.example.aichinese.dto.DtoNormalization.redactValue;

/**
 * The account's address and whether it is confirmed. {@code linkOpen}: a link that was sent still works, otherwise the
 * learner needs a new one.
 */
public record EmailConfirmationResponse(String email, boolean confirmed, boolean deliveryAvailable, boolean linkOpen) {

    @Override
    public String toString() {
        return "EmailConfirmationResponse[email=" + redactValue(email) + ", confirmed=" + confirmed + "]";
    }
}
