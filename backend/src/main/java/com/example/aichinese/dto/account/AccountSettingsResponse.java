package com.example.aichinese.dto.account;

import static com.example.aichinese.dto.DtoNormalization.redactValue;

/** Account settings payload: current profile name and e-mail, pending e-mail change, and e-mail preferences. */
public record AccountSettingsResponse(
        String fullName,
        String email,
        /** The requested address while its confirmation link is valid. */
        String pendingEmail,
        NotificationPreferencesDto notifications,
        boolean emailDeliveryAvailable) {

    @Override
    public String toString() {
        return "AccountSettingsResponse[fullName=" + redactValue(fullName)
                + ", email=" + redactValue(email)
                + ", pendingEmail=" + redactValue(pendingEmail)
                + ", notifications=" + notifications + ", emailDeliveryAvailable=" + emailDeliveryAvailable + "]";
    }
}
