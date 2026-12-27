package com.example.aichinese.util;

import java.text.Normalizer;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Helpers for normalising user-supplied text. All blankness and stripping rules share {@link #isSpace(int)} (matching
 * browser {@code trim()}): Java whitespace, Unicode space separators (including {@code U+00A0}, {@code U+2007},
 * {@code U+202F} and ideographic {@code U+3000}), and {@code U+FEFF}.
 */
public final class TextUtils {

    private static final String ELLIPSIS = "...";

    /**
     * All Unicode whitespace (including {@code U+0085} NEL, {@code U+2028}/{@code U+2029} line separators, space
     * separators) plus Java whitespace and {@code U+FEFF}, so answer normalisation and one-line summaries never retain
     * line breaks or invisible spacing.
     */
    private static final Pattern UNICODE_SPACES = Pattern.compile("(?U)[\\s\\p{javaWhitespace}\\x{FEFF}]+");

    /** ISO control characters and Unicode format/BiDi controls that must not survive answer normalization. */
    private static final Pattern CONTROL_AND_FORMAT_CHARS = Pattern.compile("[\\p{Cc}\\p{Cf}]+");
    /** Format controls and the remaining Unicode Default_Ignorable_Code_Point ranges, including glyph selectors. */
    private static final String IGNORABLE = "\\p{Cf}\\u034F\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180F\\u2065"
            + "\\u3164\\uFE00-\\uFE0F\\uFFA0\\uFFF0-\\uFFF8\\x{E0000}-\\x{E0FFF}";
    private static final String NON_CONTENT = "\\p{Z}\\p{Cc}\\p{Cs}" + IGNORABLE;
    private static final Pattern VISIBLE_TEXT = Pattern.compile("[^" + NON_CONTENT + "]");
    private static final Pattern TRACING_BASE = Pattern.compile("[^" + NON_CONTENT + "\\p{M}]");
    private static final Pattern INVISIBLE_CHARACTERS = Pattern.compile(
            "[" + IGNORABLE + "[\\p{Cc}&&[^\\r\\n\\t\\x{85}]]]+");

    /** U+FEFF, the byte-order mark: not a space for Java, but the browser's {@code trim()} removes it. */
    private static final int ZERO_WIDTH_NO_BREAK_SPACE = 0xFEFF;

    private TextUtils() {
    }

    public static boolean isNonHanLetterOrDigit(int codePoint) {
        return Character.isLetterOrDigit(codePoint) && Character.UnicodeScript.of(codePoint) != Character.UnicodeScript.HAN;
    }

    /** Removes ISO control ({@code \p{Cc}}) and invisible Unicode format/BiDi ({@code \p{Cf}}) characters. */
    public static String stripControlAndFormat(String value) {
        return value == null ? null : CONTROL_AND_FORMAT_CHARS.matcher(value).replaceAll("");
    }

    /** Keep a glyph selector with its character, but never accept it alone as a name, answer or exercise. */
    public static boolean hasVisibleText(String text) {
        return text != null && VISIBLE_TEXT.matcher(text).find();
    }

    /** Like {@link #trimToNull}, with a visible-content check for text that will be shown to a learner. */
    public static String trimVisibleToNull(String value) {
        return hasVisibleText(value) ? stripFormSpaces(value) : null;
    }

    /** A selector can split one word or separate two. Check both readings without changing the displayed text. */
    public static List<String> screeningForms(String value) {
        String folded = Normalizer.normalize(value, Normalizer.Form.NFKC);
        String joined = INVISIBLE_CHARACTERS.matcher(folded).replaceAll("");
        return joined.equals(folded) ? List.of(folded) : List.of(folded, joined);
    }

    /** One tracing cell per base character. Separators, controls and combining marks have no cell of their own. */
    public static int tracingCharacterCount(String text) {
        return text == null ? 0 : (int) TRACING_BASE.matcher(text).results().count();
    }

    /** Choice labels are selected by id. Preserve case, width, word boundaries and tones when comparing them. */
    public static String optionLabelKey(String value) {
        if (!hasVisibleText(value)) {
            return "";
        }
        String visible = stripFormSpaces(stripControlAndFormat(value));
        return Normalizer.normalize(visible, Normalizer.Form.NFC);
    }

    /** Provider drafts and previously saved quizzes must have visible, distinct labels before use. */
    public static boolean hasDistinctOptionLabels(List<String> labels) {
        var seen = new HashSet<String>();
        for (String label : labels) {
            String key = optionLabelKey(label);
            if (key.isEmpty() || !seen.add(key)) {
                return false;
            }
        }
        return true;
    }

    /** Quiz, matching and Learn answer keys ignore case, width, spacing and invisible controls. Pinyin tones stay. */
    public static String normalizeAnswerText(String value) {
        if (!hasVisibleText(value)) {
            return "";
        }
        String folded = Normalizer.normalize(stripControlAndFormat(value), Normalizer.Form.NFKC);
        return UNICODE_SPACES.matcher(folded).replaceAll("").toLowerCase(Locale.ROOT);
    }

    /** The stripped value, or {@code null} when it is null or blank. */
    public static String trimToNull(String value) {
        String stripped = stripFormSpaces(value);
        return stripped.isEmpty() ? null : stripped;
    }

    /** The stripped value in lower case (a search keyword or filter), or {@code null} when it is null or blank. */
    public static String lowerCaseOrNull(String value) {
        String stripped = trimToNull(value);
        return stripped == null ? null : stripped.toLowerCase(Locale.ROOT);
    }

    /**
     * An e-mail address in the canonical stored and compared form: outer form spaces stripped and lower-cased with
     * {@link Locale#ROOT}; {@code null} stays {@code null}.
     */
    public static String normalizeEmail(String value) {
        return value == null ? null : stripFormSpaces(value).toLowerCase(Locale.ROOT);
    }

    /** Compares mailbox identities using the same lowercase spelling as the database key. */
    public static boolean sameEmail(String first, String second) {
        String email = normalizeEmail(first);
        return email != null && !email.isEmpty() && email.equals(normalizeEmail(second));
    }

    /** {@code value} unchanged (not stripped) unless it is null or blank, then {@code fallback}. */
    public static String defaultIfBlank(String value, String fallback) {
        return isBlankOrSpaces(value) ? fallback : value;
    }

    /**
     * True when {@code value} is null or holds only what the browser's {@code trim()} removes: whitespace, Unicode
     * space separators and U+FEFF. Unlike {@link String#isBlank()}, the no-break spaces (U+00A0, U+2007, U+202F) and
     * U+FEFF count as blank too.
     */
    public static boolean isBlankOrSpaces(String value) {
        return value == null || value.codePoints().allMatch(TextUtils::isSpace);
    }

    /** Whitespace recognized when testing form input for blankness. */
    public static boolean isSpace(int codePoint) {
        return Character.isWhitespace(codePoint) || Character.isSpaceChar(codePoint) || codePoint == ZERO_WIDTH_NO_BREAK_SPACE;
    }

    /** The value without surrounding spaces ({@link #isSpace}); empty when it is null. */
    public static String stripFormSpaces(String value) {
        if (value == null) {
            return "";
        }
        int start = 0;
        int end = value.length();
        while (start < end && isSpace(value.charAt(start))) {
            start++;
        }
        while (end > start && isSpace(value.charAt(end - 1))) {
            end--;
        }
        return value.substring(start, end);
    }

    /**
     * One line: every whitespace run becomes one space and the result is stripped; {@code null} when no text remains.
     * For summaries where multi-line input must not carry its layout into a log or a response.
     */
    public static String collapseWhitespaceToNull(String value) {
        if (value == null) {
            return null;
        }
        return trimToNull(UNICODE_SPACES.matcher(value).replaceAll(" "));
    }

    /** Visible tokens separated by Unicode or Java whitespace (including {@code U+FEFF}). */
    public static List<String> splitSpaces(String value) {
        return value == null ? List.of()
                : UNICODE_SPACES.splitAsStream(value).filter(TextUtils::hasVisibleText).toList();
    }

    /** At most {@code maxLength} UTF-16 code units, never splitting a surrogate pair; {@code null} stays {@code null}. */
    public static String safeTruncate(String value, int maxLength) {
        if (value == null || value.length() <= maxLength) {
            return value;
        }
        if (maxLength <= 0) {
            return "";
        }
        boolean splitsPair = Character.isSurrogatePair(value.charAt(maxLength - 1), value.charAt(maxLength));
        return value.substring(0, splitsPair ? maxLength - 1 : maxLength);
    }

    /**
     * A one-line summary (see {@link #collapseWhitespaceToNull}) of at most {@code maxLength} characters, the
     * trailing ellipsis included; {@code null} for null or blank input.
     */
    public static String truncateWithEllipsis(String value, int maxLength) {
        String normalized = collapseWhitespaceToNull(value);
        if (normalized == null || normalized.length() <= maxLength) {
            return normalized;
        }
        if (maxLength <= ELLIPSIS.length()) {
            return safeTruncate(ELLIPSIS, maxLength);
        }
        return stripFormSpaces(safeTruncate(normalized, maxLength - ELLIPSIS.length())) + ELLIPSIS;
    }
}
