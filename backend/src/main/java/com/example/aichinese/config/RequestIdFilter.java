package com.example.aichinese.config;

import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import com.example.aichinese.observability.Signals;
import com.example.aichinese.util.RequestIdHolder;

import jakarta.servlet.AsyncEvent;
import jakarta.servlet.AsyncListener;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestIdFilter extends OncePerRequestFilter {
    private static final String ID = RequestIdFilter.class.getName() + ".id";

    @Override
    protected boolean shouldNotFilterAsyncDispatch() {
        return false;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        // Never reflect or persist arbitrary caller-supplied strings in the correlation field.
        String existing = (String) request.getAttribute(ID);
        String id = existing == null ? UUID.randomUUID().toString() : existing;
        request.setAttribute(ID, id);
        RequestIdHolder.bind(id);
        Timing timing = existing == null ? new Timing(id, group(request), response) : null;
        try {
            response.setHeader(RequestIdHolder.HEADER_NAME, id);
            chain.doFilter(request, response);
        } catch (IOException | ServletException | RuntimeException | Error failure) {
            if (timing != null) timing.failure = Signals.outcome(failure);
            throw failure;
        } finally {
            try {
                if (timing != null) timing.after(request);
            } finally {
                RequestIdHolder.unbind();
            }
        }
    }

    private static String group(HttpServletRequest request) {
        String path = request.getRequestURI();
        if (path == null) return "other";
        String root = request.getContextPath() + "/api/v1/";
        if (!path.startsWith(root)) return "other";
        String tail = path.substring(root.length());
        if (tail.equals("health") || tail.equals("health/live") || tail.equals("health/ready")) return "health";
        if (tail.startsWith("auth/")) return "auth";
        if (tail.startsWith("admin/")) return "admin";
        if (tail.startsWith("students/") || tail.startsWith("ai/") || tail.startsWith("courses/")) return "learn";
        return "other";
    }

    private static final class Timing implements AsyncListener {
        private final String id;
        private final String group;
        private final String total;
        private final long started;
        private final HttpServletResponse response;
        private final AtomicBoolean done = new AtomicBoolean();
        private volatile String failure;
        private boolean async;

        Timing(String id, String group, HttpServletResponse response) {
            this.id = id;
            this.group = group;
            this.response = response;
            this.total = group.equals("health") ? "health" : "api";
            this.started = Signals.begin(total);
        }

        void after(HttpServletRequest request) {
            if (request.isAsyncStarted()) {
                async = true;
                try {
                    request.getAsyncContext().addListener(this);
                    return;
                } catch (IllegalStateException completedDuringRegistration) {
                    // Complete exactly once even when async processing just finished.
                }
            }
            finish();
        }

        private void finish() {
            if (!done.compareAndSet(false, true)) return;
            String previous = RequestIdHolder.get();
            RequestIdHolder.bind(id);
            try {
                int code = response.getStatus();
                long nanos = System.nanoTime() - started;
                String result = failure;
                if (result == null) {
                    if (code == 408 || code == 504) result = "timeout";
                    else if (code == 503) result = "unavailable";
                    else if (code == 429) result = "rejected";
                    else if (code >= 500) result = "error";
                    else result = code >= 400 ? "invalid" : "ok";
                }
                Signals.end(total, started, result);
                if (!total.equals("health")) {
                    Signals.record(group, nanos, result);
                    if (code >= 500 || (failure != null && code < 400 && !response.isCommitted())) {
                        Signals.record("http_5xx", nanos, result);
                    } else if (code >= 400) {
                        Signals.record("http_4xx", nanos, result);
                    }
                    if (async) Signals.record("api_stream", nanos, result);
                }
            } finally {
                if (previous == null) RequestIdHolder.unbind();
                else RequestIdHolder.bind(previous);
            }
        }

        @Override public void onComplete(AsyncEvent event) { finish(); }
        @Override public void onTimeout(AsyncEvent event) { failure = "timeout"; }
        @Override public void onError(AsyncEvent event) { failure = Signals.outcome(event.getThrowable()); }
        @Override public void onStartAsync(AsyncEvent event) { event.getAsyncContext().addListener(this); }
    }
}
