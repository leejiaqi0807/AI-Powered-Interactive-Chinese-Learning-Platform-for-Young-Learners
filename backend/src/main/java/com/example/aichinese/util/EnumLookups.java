package com.example.aichinese.util;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.util.Arrays;
import java.util.EnumMap;
import java.util.Locale;
import java.util.Optional;

import org.springframework.web.server.ResponseStatusException;

/** Enum constants by the name a request, a form or a model gives them. */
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

    /** An optional filter: null for blank or ALL, the constant it names, or a 400 with {@code message}. */
    public static <E extends Enum<E>> E filter(Class<E> type, String value, String message) {
        String name = filterValue(value);
        return name == null ? null
                : tryFrom(type, name).orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, message));
    }

    /** Case-insensitive, ignores surrounding whitespace; null and blank find nothing. */
    public static <E extends Enum<E>> Optional<E> tryFrom(Class<E> type, String value) {
        String key = TextUtils.stripFormSpaces(value).toUpperCase(Locale.ROOT);
        return Arrays.stream(type.getEnumConstants()).filter(constant -> constant.name().equals(key)).findFirst();
    }
}
