package com.example.aichinese.exception;

import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

import java.time.Duration;

import org.springframework.http.HttpHeaders;
import org.springframework.web.server.ResponseStatusException;

/** HTTP 429 with a {@code Retry-After} header, so a client can say how long to wait (sign-in lockout, request limits). */
public class RetryLaterException extends ResponseStatusException {

    private final long retryAfterSeconds;

    public RetryLaterException(String reason, Duration remaining) {
        super(TOO_MANY_REQUESTS, reason);
        // HTTP accepts whole seconds. A client retrying on time must reach the end of the lockout.
        this.retryAfterSeconds = Math.max(1L, remaining.getSeconds() + (remaining.getNano() == 0 ? 0 : 1));
    }

    @Override
    public HttpHeaders getHeaders() {
        HttpHeaders headers = new HttpHeaders();
        headers.set(HttpHeaders.RETRY_AFTER, Long.toString(retryAfterSeconds));
        return headers;
    }
}
