package com.example.aichinese.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.springframework.web.server.ResponseStatusException;

/** Shared assertions for {@link ResponseStatusException} failures across unit and integration tests. */
public final class HttpErrorAssertions {

    private HttpErrorAssertions() {
    }

    public static void assertHttpError(ThrowingCallable call, int status) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ResponseStatusException.class,
                failure -> assertThat(failure.getStatusCode().value()).isEqualTo(status));
    }

    public static void assertHttpError(ThrowingCallable call, int status, String reason) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ResponseStatusException.class, failure -> {
            assertThat(failure.getStatusCode().value()).isEqualTo(status);
            assertThat(failure.getReason()).isEqualTo(reason);
        });
    }

    public static void assertHttpErrorContaining(ThrowingCallable call, int status, String fragment) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ResponseStatusException.class, failure -> {
            assertThat(failure.getStatusCode().value()).isEqualTo(status);
            assertThat(failure.getReason()).contains(fragment);
        });
    }
}
