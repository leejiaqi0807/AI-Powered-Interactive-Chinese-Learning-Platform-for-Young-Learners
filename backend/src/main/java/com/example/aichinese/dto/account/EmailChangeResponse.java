package com.example.aichinese.dto.account;

import static com.example.aichinese.dto.DtoNormalization.redactValue;

/** The address and non-secret record id of the current request. Only the emailed link can confirm it. */
public record EmailChangeResponse(String pendingEmail, Long pendingChangeId) {

    @Override
    public String toString() {
        return "EmailChangeResponse[pendingEmail=" + redactValue(pendingEmail) + "]";
    }
}
