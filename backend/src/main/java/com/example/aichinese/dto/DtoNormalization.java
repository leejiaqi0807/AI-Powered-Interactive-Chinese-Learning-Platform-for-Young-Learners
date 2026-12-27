package com.example.aichinese.dto;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.example.aichinese.util.AiInputSanitizer;
import com.example.aichinese.util.TextUtils;

/** Normalisation and {@code toString()} helpers shared by the request and response records. */
public final class DtoNormalization {

    private static final String REDACTED = "<redacted>";
    /** Applies to newly set passwords. Existing credentials can still be used for sign-in. */
    public static final int MIN_PASSWORD_CODE_POINTS = 8;
    /** Single-line names exclude controls, formatting, unpaired surrogates and Unicode line separators. */
    public static final String NO_CONTROL_CHARS_PATTERN = "^[^\\p{Cc}\\p{Cf}\\p{Cs}\\p{Zl}\\p{Zp}]*$";

    private DtoNormalization() {
    }

    /** Strip form whitespace before validation, preserving an omitted field for partial updates. */
    public static String strip(String value) {
        return value == null ? null : TextUtils.stripFormSpaces(value);
    }

    /**
     * A name can be pasted with invisible characters (zero-width spaces, text direction marks): they are no part of it.
     * The tab between two cells of a table is a space.
     */
    public static String stripName(String value) {
        if (value == null) {
            return null;
        }
        String name = TextUtils.stripFormSpaces(value.replaceAll("\\p{Cf}", "").replace('\t', ' '));
        return TextUtils.hasVisibleText(name) ? name : "";
    }

    /** Normalise CRLF/CR line breaks to LF and strip unsafe controls, chat tokens and outer form spaces. */
    public static String sanitizeMultiline(String value) {
        if (value == null) {
            return null;
        }
        return AiInputSanitizer.sanitizeUnbounded(value.replace("\r\n", "\n").replace('\r', '\n'));
    }

    /** Strip invisible control/BiDi format characters and outer form whitespace, converting blank answers to {@code null}. */
    public static String stripAnswer(String value) {
        return TextUtils.trimVisibleToNull(TextUtils.stripControlAndFormat(value));
    }

    /** Leaves null elements for Bean Validation to report at their actual list positions. */
    public static <T> List<T> immutableListOrEmpty(List<T> values) {
        return values == null ? List.of() : values.stream().toList();
    }

    /** Preserves {@code null} so {@code @NotNull} rejects missing lists, while copying non-null lists immutably. */
    public static <T> List<T> immutableListOrNull(List<T> values) {
        return values == null ? null : values.stream().toList();
    }

    /** Snapshot both the fields and their messages, preserving the order shown on the form. */
    public static Map<String, List<String>> immutableFieldErrors(Map<String, List<String>> errors) {
        if (errors.isEmpty()) {
            return Map.of();
        }
        Map<String, List<String>> copy = new LinkedHashMap<>(errors);
        copy.replaceAll((field, messages) -> List.copyOf(messages));
        return Collections.unmodifiableMap(copy);
    }

    /** For diagnostics, count entries without including their contents. */
    public static int sizeOrZero(List<?> values) {
        return values == null ? 0 : values.size();
    }

    /** For toString(): hides a personal value but shows whether it is present. */
    public static String redactValue(String value) {
        return value == null ? "null" : REDACTED;
    }

    /** Catalog practice keys are decimal IDs or zero-based indices. Omit arbitrary request text in diagnostics. */
    public static String diagnosticItemKey(String key) {
        return key != null && key.matches("[0-9]{1,19}") ? key : redactValue(key);
    }

    /** For toString(): hides free text but keeps its length. */
    public static String redactLength(String value) {
        return value == null ? "null" : "<redacted:" + value.length() + ">";
    }
}
