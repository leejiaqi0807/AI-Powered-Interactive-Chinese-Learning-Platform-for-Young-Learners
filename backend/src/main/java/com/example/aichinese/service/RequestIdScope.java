package com.example.aichinese.service;

import com.example.aichinese.util.RequestIdHolder;

/** Propagate just the request id, never the user's security context, request, or other MDC fields. */
public final class RequestIdScope implements AutoCloseable {
    private final String previous = RequestIdHolder.get();

    public RequestIdScope(String id) {
        restore(id);
    }

    private static void restore(String id) {
        if (id == null) RequestIdHolder.unbind();
        else RequestIdHolder.bind(id);
    }

    @Override
    public void close() {
        restore(previous);
    }
}
