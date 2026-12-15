package com.example.aichinese.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.springframework.web.server.ResponseStatusException;

/** Shared assertions for {@link ResponseStatusException} failures across unit and integration tests. */
public final class HttpErrorAssertions {

    private HttpErrorAssertions() {
    }

    public static ResponseStatusException assertHttpError(ThrowingCallable call, int status) {
        var failure = assertThrows(ResponseStatusException.class, call::call);
        assertThat(failure.getStatusCode().value()).isEqualTo(status);
        return failure;
    }

    public static void assertHttpError(ThrowingCallable call, int status, String reason) {
        assertThat(assertHttpError(call, status).getReason()).isEqualTo(reason);
    }

    public static void assertHttpErrorContaining(ThrowingCallable call, int status, String fragment) {
        assertThat(assertHttpError(call, status).getReason()).contains(fragment);
    }
}
