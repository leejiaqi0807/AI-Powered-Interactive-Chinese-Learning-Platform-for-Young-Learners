package com.example.aichinese.dto.auth;

import static com.example.aichinese.dto.DtoNormalization.MIN_PASSWORD_CODE_POINTS;
import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.dto.DtoNormalization.stripName;
import static com.example.aichinese.util.TextUtils.normalizeEmail;
import static com.example.aichinese.util.TextUtils.trimToNull;

import org.hibernate.validator.constraints.CodePointLength;

import com.example.aichinese.dto.DtoNormalization;
import com.example.aichinese.dto.RequiredEmail;
import com.example.aichinese.util.LanguageCodes;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record RegisterStudentRequest(
        @NotBlank(message = "Full name is required")
        @Pattern(regexp = DtoNormalization.NO_CONTROL_CHARS_PATTERN, message = "Full name contains unsupported control characters")
        @Size(max = 120, message = "Full name must be at most 120 characters")
        String fullName,
        @RequiredEmail String email,
        @NotBlank(message = "Password is required")
        @CodePointLength(min = MIN_PASSWORD_CODE_POINTS, message = "Password must be at least {min} characters")
        @Schema(minLength = MIN_PASSWORD_CODE_POINTS)
        @MaxUtf8Bytes
        String password,
        @NotBlank(message = "Confirm password is required")
        @MaxUtf8Bytes
        String confirmPassword,
        @Pattern(regexp = LanguageCodes.SUPPORTED_PATTERN, message = "Preferred language must be one of en, ms, or zh-CN")
        String preferredLanguage,
        @AssertTrue(message = "Confirm you are 18 or older and accept the terms and privacy notice.")
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED)
        boolean consent) {

    public RegisterStudentRequest {
        fullName = stripName(fullName);
        email = normalizeEmail(email);
        preferredLanguage = trimToNull(preferredLanguage);
    }

    @Override
    public String toString() {
        return "RegisterStudentRequest[fullName=" + redactValue(fullName)
                + ", email=" + redactValue(email)
                + ", password=" + redactValue(password)
                + ", confirmPassword=" + redactValue(confirmPassword)
                + ", preferredLanguage=" + LanguageCodes.normalize(preferredLanguage) + "]";
    }
}
