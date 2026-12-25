package com.example.aichinese.entity.enums;

import java.util.EnumMap;
import java.util.Locale;
import java.util.Optional;

import com.example.aichinese.util.TextUtils;

public final class EnumLookups {

    private EnumLookups() {
    }

    /** A fresh counter for each value, including categories absent from grouped query results. */
    public static <E extends Enum<E>> EnumMap<E, Long> zeroCounts(Class<E> type) {
        EnumMap<E, Long> counts = new EnumMap<>(type);
        for (E value : type.getEnumConstants()) {
            counts.put(value, 0L);
        }
        return counts;
    }

    /** For filters that accept ALL as well as a blank value to select every row. */
    public static String filterValue(String value) {
        String normalized = TextUtils.trimToNull(value);
        return normalized == null || "ALL".equalsIgnoreCase(normalized) ? null : normalized.toUpperCase(Locale.ROOT);
    }

    /** Case-insensitive, ignores surrounding whitespace; null and blank find nothing. */
    public static <E extends Enum<E>> Optional<E> tryFrom(Class<E> type, String value) {
        String trimmed = TextUtils.trimToNull(value);
        if (trimmed == null) {
            return Optional.empty();
        }
        String key = trimmed.toUpperCase(Locale.ROOT);
        for (E constant : type.getEnumConstants()) {
            if (constant.name().equals(key)) {
                return Optional.of(constant);
            }
        }
        return Optional.empty();
    }
}
