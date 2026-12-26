package com.example.aichinese.exception;

import java.util.List;

import org.springframework.http.HttpStatusCode;

import com.example.aichinese.util.TextUtils;

public final class FriendlyErrorMessageResolver {

    public static final String SESSION_EXPIRED =
            "Your session has expired. Please sign in again to continue.";
    public static final String SIGN_IN_REQUIRED =
            "Please sign in to continue.";
    public static final String PERMISSION_DENIED =
            "You do not have permission to perform this action. Contact an administrator if needed.";
    public static final String NOT_FOUND =
            "We could not find the item you requested. Please refresh and try again.";
    public static final String VALIDATION_FAILED =
            "The information you entered is incomplete or invalid. Please check it and try again.";
    public static final String INVALID_REQUEST =
            "The request could not be processed. Please check the input and try again.";
    public static final String UPLOAD_FAILED =
            "The file upload did not work. Please check the file type and size, then try again.";
    public static final String UPLOAD_TOO_LARGE =
            "The file is too large. Please choose a smaller file and try again.";
    public static final String SERVER_UNAVAILABLE =
            "The service is temporarily unavailable. Please try again later.";
    private static final String TOO_MANY_REQUESTS =
            "You are doing that too often. Please wait a moment and try again.";
    public static final String CONFLICT =
            "The request conflicts with the current state. Please refresh and try again.";
    private static final String OPERATION_FAILED =
            "We could not complete that action. Please try again shortly.";

    public static final String INVALID_CREDENTIALS = "Invalid email or password.";
    public static final String ACCOUNT_UNAVAILABLE =
            "This account is currently unavailable. Please contact the platform administrator.";
    public static final String HINTS_DISABLED = "Hints are off in your settings.";
    public static final String TOO_MANY_WRONG_PASSWORDS = "Too many wrong passwords. Please try again later.";
    public static final String DAILY_AI_LIMIT = "Daily AI request limit reached.";
    public static final String CONFIRMATION_LINK_COOLDOWN =
            "We just sent a link. Please wait a minute before asking for another one.";
    public static final String DAILY_CONFIRMATION_LINK_LIMIT =
            "You have reached the confirmation link limit for the past day. Please try again later.";

    private static final int MAX_VERBATIM_LENGTH = 400;

    // Match the entire reason. Internal diagnostics can also contain a user-facing phrase.
    private static final List<String> EXPLICIT_PASSTHROUGH_MESSAGES = List.of(
            INVALID_CREDENTIALS, ACCOUNT_UNAVAILABLE, HINTS_DISABLED, TOO_MANY_WRONG_PASSWORDS,
            DAILY_AI_LIMIT, CONFIRMATION_LINK_COOLDOWN, DAILY_CONFIRMATION_LINK_LIMIT);

    private FriendlyErrorMessageResolver() {
    }

    public static String resolve(HttpStatusCode statusCode, String rawMessage) {
        int status = statusCode.value();
        if (status >= 500) {
            return SERVER_UNAVAILABLE;
        }

        String message = TextUtils.collapseWhitespaceToNull(rawMessage);
        if (message != null && EXPLICIT_PASSTHROUGH_MESSAGES.contains(message)) {
            return message;
        }
        return switch (status) {
            case 401 -> SESSION_EXPIRED;
            case 403 -> PERMISSION_DENIED;
            case 429 -> TOO_MANY_REQUESTS;
            case 404 -> message != null ? passthrough(message) : NOT_FOUND;
            // Other 4xx messages (validation, uploads, conflicts) are written for users and shown as they are.
            default -> message != null ? passthrough(message) : OPERATION_FAILED;
        };
    }

    private static String passthrough(String collapsedMessage) {
        return TextUtils.safeTruncate(collapsedMessage, MAX_VERBATIM_LENGTH).stripTrailing();
    }
}
