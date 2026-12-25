package com.example.aichinese.controller;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.YearMonth;
import java.time.format.DateTimeParseException;

import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.EnumLookups;
import com.example.aichinese.entity.enums.MistakeSource;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.util.TextUtils;

/** Path and query parameters of the Learn, Practice and Progress endpoints. */
final class LearnParams {

    private LearnParams() {
    }

    /** A Practice type slug ({@code flashcards}, {@code drag-drop} ...); an unknown slug is not a page. */
    static PracticeType practiceType(String slug) {
        return PracticeType.tryFrom(slug)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Unknown practice type."));
    }

    /** Optional query filter: blank means every type; an unknown slug is 400 like {@link #optionalStatus}. */
    static PracticeType optionalPracticeType(String value) {
        if (TextUtils.isBlankOrSpaces(value)) {
            return null;
        }
        return PracticeType.tryFrom(value)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Unknown practice type."));
    }

    static ContentStatus optionalStatus(String value) {
        return optionalStatus(ContentStatus.class, value);
    }

    static PublishStatus optionalPublishStatus(String value) {
        return optionalStatus(PublishStatus.class, value);
    }

    private static <T extends Enum<T>> T optionalStatus(Class<T> statuses, String value) {
        if (TextUtils.isBlankOrSpaces(value)) {
            return null;
        }
        return EnumLookups.tryFrom(statuses, value)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Unknown status."));
    }

    /** {@code all} (or blank) means both sources. */
    static MistakeSource optionalMistakeSource(String value) {
        String key = EnumLookups.filterValue(value);
        return key == null ? null : EnumLookups.tryFrom(MistakeSource.class, key)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Unknown Revision source."));
    }

    /** Only omission requests a batch. Spring binds an empty Long to null and repeated Longs to the first ID. */
    static Long optionalMistakeId(String value) {
        if (value == null) {
            return null;
        }
        if (value.matches("[0-9]+")) {
            try {
                long id = Long.parseLong(value);
                if (id > 0) {
                    return id;
                }
            } catch (NumberFormatException ignored) {
                // Outside the database ID range.
            }
        }
        throw new ResponseStatusException(BAD_REQUEST, "Choose one item from your Revision list.");
    }

    static YearMonth optionalMonth(String value) {
        String month = TextUtils.trimToNull(value);
        try {
            return month == null ? null : YearMonth.parse(month);
        } catch (DateTimeParseException exception) {
            throw new ResponseStatusException(BAD_REQUEST, "Month must look like 2026-05.");
        }
    }
}
