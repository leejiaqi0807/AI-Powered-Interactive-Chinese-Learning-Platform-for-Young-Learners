package com.example.aichinese.dto.audit;

import static com.example.aichinese.dto.DtoNormalization.sizeOrZero;
import static com.example.aichinese.entity.AuditLog.MAX_ACTION_TYPE_LENGTH;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.LocalDate;
import java.util.List;

import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.server.ResponseStatusException;

import jakarta.validation.constraints.Size;

/** Shared query filters for audit search and CSV export. */
public record AuditQueryParams(
        @Size(max = 200, message = "Keyword must not exceed 200 characters.")
        String keyword,
        @Size(max = 100, message = "Choose at most {max} action types.")
        List<@Size(max = MAX_ACTION_TYPE_LENGTH, message = "Action type must not exceed {max} characters.") String>
                matchedActions,
        /** AI feature keys whose translated name matches the keyword: provider changes store the key as their target. */
        @Size(max = 100, message = "Choose at most {max} AI features.")
        List<@Size(max = MAX_ACTION_TYPE_LENGTH, message = "AI feature must not exceed {max} characters.") String>
                matchedFeatures,
        /** True when the keyword matches the translated name of a deleted account, which is stored in English. */
        Boolean matchesDeletedAccounts,
        @Size(max = MAX_ACTION_TYPE_LENGTH, message = "Action type must not exceed {max} characters.")
        String actionType,
        @Size(max = 200, message = "Actor must not exceed 200 characters.")
        String actor,
        @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
        LocalDate from,
        @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
        LocalDate to,
        Long userId) {

    @Override
    public String toString() {
        return "AuditQueryParams[matchedActions=" + sizeOrZero(matchedActions)
                + ", from=" + from + ", to=" + to + ", userId=" + userId + "]";
    }

    /** Validate after MVC binding so the client gets the specific filter error. */
    public void validateDates() {
        validateDateBounds(from);
        validateDateBounds(to);
        if (from != null && to != null && from.isAfter(to)) {
            throw new ResponseStatusException(BAD_REQUEST, "The from date must be on or before the to date.");
        }
    }

    private static void validateDateBounds(LocalDate date) {
        if (date != null && (date.getYear() < 1001 || date.getYear() > 9998)) {
            throw new ResponseStatusException(BAD_REQUEST, "Date filter is out of the supported range.");
        }
    }
}
