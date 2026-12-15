package com.example.aichinese.dto;

import java.util.List;
import java.util.Map;

import com.example.aichinese.util.RequestIdHolder;

public record ApiResponse<T>(
        boolean success,
        String message,
        T data,
        Map<String, List<String>> fieldErrors,
        String requestId) {

    public ApiResponse {
        fieldErrors = DtoNormalization.immutableFieldErrors(fieldErrors);
    }

    public static <T> ApiResponse<T> success(String message, T data) {
        return new ApiResponse<>(true, message, data, Map.of(), RequestIdHolder.get());
    }

    public static <T> ApiResponse<T> failure(String message) {
        return failure(message, Map.of());
    }

    public static <T> ApiResponse<T> failure(String message, Map<String, List<String>> fieldErrors) {
        return new ApiResponse<>(false, message, null, fieldErrors, RequestIdHolder.get());
    }

    public static <T> ApiResponse<T> failureWithData(String message, T data) {
        return new ApiResponse<>(false, message, data, Map.of(), RequestIdHolder.get());
    }
}
