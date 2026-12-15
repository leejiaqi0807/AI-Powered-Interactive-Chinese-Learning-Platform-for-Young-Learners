package com.example.aichinese.exception;

import java.util.List;
import java.util.Map;

import com.example.aichinese.dto.DtoNormalization;

/**
 * Validation a service does itself (rules that depend on saved state): answered like bean validation, HTTP 400 with
 * the generic message and the user-facing message of each field ({@link GlobalExceptionHandler}).
 */
public class FieldValidationException extends RuntimeException {

    private final transient Map<String, List<String>> fieldErrors;

    public FieldValidationException(Map<String, List<String>> fieldErrors) {
        super("Request failed validation: " + fieldErrors.keySet());
        this.fieldErrors = DtoNormalization.immutableFieldErrors(fieldErrors);
    }

    public Map<String, List<String>> fieldErrors() {
        return fieldErrors;
    }
}
