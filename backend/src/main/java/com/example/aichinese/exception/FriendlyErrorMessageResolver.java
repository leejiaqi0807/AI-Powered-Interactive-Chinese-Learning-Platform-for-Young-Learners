package com.example.aichinese.exception;

import java.util.List;
import java.util.Locale;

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

    private static final int MAX_VERBATIM_LENGTH = 400;

    /**
     * Specific, user-actionable messages that must reach the user verbatim for any 4xx status (5xx responses always
     * return the generic server error): account state, the learner's own hints-off setting, the pause after wrong
     * passwords, the daily AI quota and the two limits of "Send the link again" (a one-minute interval and a rolling
     * one-day cap).
     */
    private static final List<String> EXPLICIT_PASSTHROUGH_HINTS = List.of(
            "account is currently unavailable",
            "hints are off in your settings",
            "too many wrong passwords",
            "daily ai request limit reached",
            "we just sent a link. please wait a minute before asking for another one",
            "you have reached the confirmation link limit");

    private static final String BAD_CREDENTIALS_HINT = "invalid email or password";

    private FriendlyErrorMessageResolver() {
    }

    public static String resolve(HttpStatusCode statusCode, String rawMessage) {
        int status = statusCode.value();
        if (status >= 500) {
            return SERVER_UNAVAILABLE;
        }

        String message = TextUtils.collapseWhitespaceToNull(rawMessage);
        return switch (status) {
            case 401 -> isExplicitPassthrough(message, true) ? passthrough(message) : SESSION_EXPIRED;
            case 403 -> isExplicitPassthrough(message, false) ? passthrough(message) : PERMISSION_DENIED;
            case 429 -> isExplicitPassthrough(message, false) ? passthrough(message) : TOO_MANY_REQUESTS;
            case 404 -> message != null ? passthrough(message) : NOT_FOUND;
            // Other 4xx messages (validation, uploads, conflicts) are written for users and shown as they are.
            default -> message != null ? passthrough(message) : OPERATION_FAILED;
        };
    }

    private static boolean isExplicitPassthrough(String message, boolean allowBadCredentials) {
        if (message == null) {
            return false;
        }
        String normalized = message.toLowerCase(Locale.ROOT);
        return (allowBadCredentials && normalized.contains(BAD_CREDENTIALS_HINT))
                || EXPLICIT_PASSTHROUGH_HINTS.stream().anyMatch(normalized::contains);
    }

    private static String passthrough(String collapsedMessage) {
        return TextUtils.safeTruncate(collapsedMessage, MAX_VERBATIM_LENGTH).stripTrailing();
    }
}
