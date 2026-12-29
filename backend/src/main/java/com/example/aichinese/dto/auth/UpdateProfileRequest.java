package com.example.aichinese.dto.auth;

import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.dto.DtoNormalization.strip;
import static com.example.aichinese.dto.DtoNormalization.stripName;

import com.example.aichinese.dto.DtoNormalization;
import com.example.aichinese.util.LanguageCodes;

import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Profile settings any signed-in role may change (FRAUTH07). Omitted fields keep their stored values.
 */
public record UpdateProfileRequest(
        @Pattern(regexp = "(?s).+", message = "Display name is required.")
        @Pattern(regexp = DtoNormalization.NO_CONTROL_CHARS_PATTERN, message = "Display name contains unsupported control characters.")
        @Size(max = 120, message = "Display name must be 120 characters or fewer.")
        String displayName,

        @Pattern(regexp = LanguageCodes.SUPPORTED_PATTERN, message = "Preferred language must be en, ms or zh-CN.")
        String preferredLanguage,

        @Size(max = 120, message = "Display name must be 120 characters or fewer.")
        String expectedDisplayName) {

    public UpdateProfileRequest(String displayName, String preferredLanguage) {
        this(displayName, preferredLanguage, null);
    }

    public UpdateProfileRequest {
        displayName = stripName(displayName);
        preferredLanguage = strip(preferredLanguage);
    }

    @Override
    public String toString() {
        return "UpdateProfileRequest[displayName=" + redactValue(displayName)
                + ", preferredLanguage=" + LanguageCodes.normalize(preferredLanguage) + "]";
    }
}
