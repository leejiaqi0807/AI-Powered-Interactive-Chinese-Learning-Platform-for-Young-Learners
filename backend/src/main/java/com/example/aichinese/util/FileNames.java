package com.example.aichinese.util;

/**
 * File-name cleaning shared by the upload pipeline (the stored original name) and the download response
 * ({@code Content-Disposition} file name).
 */
public final class FileNames {

    private FileNames() {
    }

    /**
     * Replaces control, format and path/shell-tricky characters ({@code " * / : < > ? \ |}) with a single
     * {@code _} per run, collapses whitespace runs to one space, and drops leading dots and surrounding
     * whitespace. The result may be empty.
     */
    public static String sanitize(String value) {
        if (value == null) {
            return "";
        }
        StringBuilder sanitized = new StringBuilder(value.length());
        value.codePoints().forEach(codePoint -> {
            if (isUnsafeCodePoint(codePoint)) {
                appendUnlessLast(sanitized, '_');
            } else if (TextUtils.isSpace(codePoint)) {
                appendUnlessLast(sanitized, ' ');
            } else {
                sanitized.appendCodePoint(codePoint);
            }
        });
        return sanitized.toString().replaceFirst("^[. ]+", "").stripTrailing();
    }

    private static boolean isUnsafeCodePoint(int codePoint) {
        return Character.isISOControl(codePoint)
                || Character.getType(codePoint) == Character.FORMAT
                || switch (codePoint) {
                    case '"', '*', '/', ':', '<', '>', '?', '\\', '|' -> true;
                    default -> false;
                };
    }

    /** One replacement stands for a whole run. */
    private static void appendUnlessLast(StringBuilder sanitized, char replacement) {
        if (sanitized.isEmpty() || sanitized.charAt(sanitized.length() - 1) != replacement) {
            sanitized.append(replacement);
        }
    }
}
