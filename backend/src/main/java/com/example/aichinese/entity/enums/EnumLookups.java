package com.example.aichinese.entity.enums;

import java.util.Arrays;
import java.util.EnumMap;
import java.util.Locale;
import java.util.Optional;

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

    /** Case-insensitive, ignores surrounding whitespace; null and blank find nothing. */
    public static <E extends Enum<E>> Optional<E> tryFrom(Class<E> type, String value) {
        if (value == null || value.isBlank()) {
            return Optional.empty();
        }
        String key = value.strip().toUpperCase(Locale.ROOT);
        return Arrays.stream(type.getEnumConstants())
                .filter(constant -> constant.name().equals(key))
                .findFirst();
    }
}
