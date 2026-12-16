package com.example.aichinese.util;

import java.time.OffsetDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;

/**
 * Builds RFC 4180 CSV text. Protects formula-like text, including full-width operators and invisible prefixes,
 * while keeping numbers numeric. Offset times are written as {@code yyyy-MM-dd HH:mm:ssXXX}.
 */
public final class CsvWriter {

    private static final String LINE_END = "\r\n";
    private static final String FORMULA_TRIGGERS = "=+-@＝＋－＠\t\r\n";
    private static final DateTimeFormatter OFFSET_TIME =
            DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ssXXX", Locale.ROOT);

    private final StringBuilder text = new StringBuilder();

    public CsvWriter row(List<?> cells) {
        for (int index = 0; index < cells.size(); index++) {
            if (index > 0) {
                text.append(',');
            }
            text.append(cell(cells.get(index)));
        }
        text.append(LINE_END);
        return this;
    }

    @Override
    public String toString() {
        return text.toString();
    }

    private static String cell(Object value) {
        if (value == null) {
            return "";
        }
        String raw = value instanceof OffsetDateTime offsetTime ? OFFSET_TIME.format(offsetTime) : value.toString();
        if (!(value instanceof Number) && needsFormulaNeutralization(raw)) {
            raw = "'" + raw;
        }
        boolean needsQuotes = raw.indexOf(',') >= 0 || raw.indexOf('"') >= 0
                || raw.indexOf('\n') >= 0 || raw.indexOf('\r') >= 0;
        return needsQuotes ? '"' + raw.replace("\"", "\"\"") + '"' : raw;
    }

    private static boolean needsFormulaNeutralization(String raw) {
        for (int i = 0; i < raw.length();) {
            int ch = raw.codePointAt(i);
            if (FORMULA_TRIGGERS.indexOf(ch) >= 0) {
                return true;
            }
            if (!TextUtils.isSpace(ch) && !Character.isISOControl(ch) && Character.getType(ch) != Character.FORMAT) {
                return false;
            }
            i += Character.charCount(ch);
        }
        return false;
    }
}
