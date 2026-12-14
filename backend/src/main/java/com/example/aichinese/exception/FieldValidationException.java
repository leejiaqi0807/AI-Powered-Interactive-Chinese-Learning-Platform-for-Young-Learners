package com.example.aichinese.exception;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Validation a service does itself (rules that depend on saved state): answered like bean validation, HTTP 400 with
 * the generic message and the user-facing message of each field ({@link GlobalExceptionHandler}).
 */
public class FieldValidationException extends RuntimeException {

    private final transient Map<String, List<String>> fieldErrors;

    public FieldValidationException(Map<String, List<String>> fieldErrors) {
        super("Request failed validation: " + fieldErrors.keySet());
        this.fieldErrors = Collections.unmodifiableMap(new LinkedHashMap<>(fieldErrors));
    }

    public Map<String, List<String>> fieldErrors() {
        return fieldErrors;
    }
}
