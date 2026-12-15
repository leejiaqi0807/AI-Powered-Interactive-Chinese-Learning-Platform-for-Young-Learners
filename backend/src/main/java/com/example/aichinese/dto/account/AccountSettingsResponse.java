package com.example.aichinese.dto.account;

import static com.example.aichinese.dto.DtoNormalization.redactValue;

import com.fasterxml.jackson.annotation.JsonUnwrapped;

/** Account settings payload: current profile name and e-mail, pending e-mail change, and e-mail preferences. */
public record AccountSettingsResponse(
        String fullName,
        String email,
        @JsonUnwrapped EmailChangeResponse pendingChange,
        NotificationPreferencesDto notifications,
        boolean emailDeliveryAvailable) {

    @Override
    public String toString() {
        return "AccountSettingsResponse[fullName=" + redactValue(fullName)
                + ", email=" + redactValue(email)
                + ", pendingChange=" + pendingChange
                + ", notifications=" + notifications + ", emailDeliveryAvailable=" + emailDeliveryAvailable + "]";
    }
}
