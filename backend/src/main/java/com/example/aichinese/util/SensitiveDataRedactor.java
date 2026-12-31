package com.example.aichinese.util;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Central redaction rules for log and audit text.
 *
 * <p>Keep this class conservative: leaking one token, email address, or
 * session identifier in a log stream is much worse than over-redacting a
 * diagnostic sentence.</p>
 */
public final class SensitiveDataRedactor {

    public static final String REDACTED = "[REDACTED]";

    /** Invisible formatting can occur in the middle of a copied address or credential name. */
    private static final Pattern FORMAT_CHARACTERS = Pattern.compile("\\p{Cf}+");
    private static final Pattern OTHER_CONTROL_CHARACTERS = Pattern.compile("[\\p{Cc}&&[^\r\n\t]]");
    /**
     * Possessive body for JSON-escaped double-quoted strings ({@code \"...\"}); consumes double-escaped backslashes
     * ({@code \\\\}) and inner escaped quotes ({@code \\\"}) without catastrophic backtracking on unclosed strings.
     */
    private static final String ESCAPED_QUOTED_BODY =
            "(?:\\\\\\\\\\\\\\\\|\\\\\\\\\\\\\"|\\\\(?!\")|[^\\\\])*+(?:\\\\\"|\\\\?\\z)";
    private static final String ESCAPED_QUOTED_VALUE = "\\\\\"" + ESCAPED_QUOTED_BODY;
    /** Group 2 holds the opening quote. The possessive body prevents backtracking on unclosed values. */
    private static final String QUOTED_BODY = "(?:\\\\[\\s\\S]|(?!\\2)[^\\\\])*+(?:\\2|\\\\?\\z)";
    private static final String QUOTED_VALUE = "([\"'])" + QUOTED_BODY;
    private static final String SENSITIVE_KEYS =
            "(?:raw[-_ ]?)?(?:(?:access|refresh|id|reset|csrf|session|invite|run|confirm(?:ation)?)[-_ ]?)?"
                    + "(?:token|jwt)(?:[-_ ]?hash)?"
                    + "|(?:run[-_ ]?)?signature|ref_text"
                    + "|(?:session[-_ ]?id|jsessionid|sid)"
                    + "|password[-_ ]?hash"
                    + "|(?:t?otp|manual[-_ ]?key|recovery[-_ ]?code|permit|enrollment[-_ ]?token|sealed[-_ ]?seed)"
                    + "|(?:invite|confirm(?:ation)?)[-_ ]?code|invite"
                    + "|(?:(?:current|new|confirm|old)[-_ ]?)?password|passcode|credential"
                    + "|(?:(?:client|app|jwt|signing)[-_ ]?)?secret(?:[-_ ]?(?:key|id))?"
                    + "|(?:x[-_ ]?)?api[-_ ]?key|email";
    private static final Pattern RECOVERY_ARRAY = Pattern.compile(
            "(?i)(\\brecovery[-_ ]?codes\\b(?:\\\\?[\"'])?\\s*[:=]\\s*)\\[[^\\]]*+(?:\\]|$)");
    private static final String SENSITIVE_LINK_KEYS = "(?:reset|invite|confirm(?:ation)?)[-_ ]?link";
    private static final String JSON_SENSITIVE_KEYS =
            SENSITIVE_KEYS + "|" + SENSITIVE_LINK_KEYS + "|authorization|(?:set[-_ ]?)?cookie";
    private static final Pattern AUTHORIZATION_HEADER_PATTERN = Pattern.compile(
            "(?i)(\\bauthorization\\s*(?:[:=])\\s*)(?:" + ESCAPED_QUOTED_VALUE
                    + "|" + QUOTED_VALUE
                    + "|\\[[^\\r\\n\\]]*\\]"
                    + "|(?:digest|aws4-hmac-sha256|tc3-hmac-sha256)\\s+[^\\r\\n]+"
                    + "|(?:(?:bearer|basic|token|apikey|api[-_]?key|negotiate)\\s+)?\\S+)");
    private static final Pattern COOKIE_HEADER_PATTERN = Pattern.compile(
            "(?i)(\\b(?:set[-_ ]?)?cookie\\s*(?:[:=])\\s*)(?:" + ESCAPED_QUOTED_VALUE + "[^\\r\\n]*"
                    + "|" + QUOTED_VALUE + "[^\\r\\n]*|[^\\r\\n]+)");
    /** "Bearer &lt;token&gt;"; the words "bearer token(s)" in a sentence are not a credential. */
    private static final Pattern BEARER_TOKEN_PATTERN = Pattern.compile("(?i)\\bbearer\\s+(?!tokens?\\b)[^\\s,;\\]]+");
    /**
     * Quoted JSON properties whose key names a secret or credential; backreferences the opening quote so apostrophes
     * inside double-quoted values (e.g. {@code "don't-leak"}) cannot terminate redaction early.
     */
    private static final Pattern JSON_SENSITIVE_VALUE_PATTERN = Pattern.compile(
            "(?i)([\"'](?:" + JSON_SENSITIVE_KEYS + ")[\"']\\s*:\\s*([\"']))" + QUOTED_BODY);
    /** Reuse the key's closing quote (including its escape in nested JSON) around the replacement. */
    private static final Pattern JSON_SENSITIVE_NUMERIC_PATTERN = Pattern.compile(
            "(?i)([\"'](?:" + JSON_SENSITIVE_KEYS + ")(\\\\?[\"'])\\s*:\\s*)-?\\d+(?:\\.\\d+)?(?:e[+-]?\\d+)?");
    /**
     * JSON-inside-JSON escaped properties (e.g. {@code {\"password\":\"abc\\\"def\"}}).
     */
    private static final Pattern ESCAPED_JSON_SENSITIVE_VALUE_PATTERN = Pattern.compile(
            "(?i)(\\\\\"(?:" + JSON_SENSITIVE_KEYS + ")\\\\\"\\s*:\\s*\\\\\")" + ESCAPED_QUOTED_BODY);
    private static final Pattern RESET_LINK_ASSIGNMENT_PATTERN = Pattern.compile(
            "(?i)\\b(" + SENSITIVE_LINK_KEYS + ")\\b\\s*(?:[:=])\\s*(?:" + ESCAPED_QUOTED_VALUE
                    + "|" + QUOTED_VALUE + "|\\S+)");
    private static final Pattern SENSITIVE_ASSIGNMENT_PATTERN = Pattern.compile(
            "(?i)\\b(" + SENSITIVE_KEYS + ")\\b\\s*(?:[:=])\\s*(?:" + ESCAPED_QUOTED_VALUE
                    + "|" + QUOTED_VALUE + "|[^\\s\"',;&}]+)");

    private SensitiveDataRedactor() {
    }

    public static String redactText(String value) {
        if (value == null || value.isEmpty()) {
            return value;
        }

        String redacted = FORMAT_CHARACTERS.matcher(value).replaceAll("");
        redacted = OTHER_CONTROL_CHARACTERS.matcher(redacted).replaceAll(" ");
        redacted = RECOVERY_ARRAY.matcher(redacted).replaceAll("$1[]");
        redacted = JSON_SENSITIVE_VALUE_PATTERN.matcher(redacted).replaceAll("$1" + REDACTED + "$2");
        redacted = JSON_SENSITIVE_NUMERIC_PATTERN.matcher(redacted).replaceAll("$1$2" + REDACTED + "$2");
        redacted = ESCAPED_JSON_SENSITIVE_VALUE_PATTERN.matcher(redacted)
                .replaceAll("$1" + REDACTED + Matcher.quoteReplacement("\\\""));
        redacted = AUTHORIZATION_HEADER_PATTERN.matcher(redacted).replaceAll("$1" + REDACTED);
        redacted = COOKIE_HEADER_PATTERN.matcher(redacted).replaceAll("$1" + REDACTED);
        redacted = BEARER_TOKEN_PATTERN.matcher(redacted).replaceAll("Bearer " + REDACTED);
        redacted = RESET_LINK_ASSIGNMENT_PATTERN.matcher(redacted).replaceAll("$1=" + REDACTED);
        redacted = SENSITIVE_ASSIGNMENT_PATTERN.matcher(redacted).replaceAll("$1=" + REDACTED);
        return PersonalDataRedactor.redactEmails(redacted, REDACTED);
    }
}
