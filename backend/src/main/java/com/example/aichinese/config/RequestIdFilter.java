package com.example.aichinese.config;

import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;

import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.lang.NonNull;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import com.example.aichinese.util.RequestIdHolder;
import com.example.aichinese.util.TextUtils;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestIdFilter extends OncePerRequestFilter {

    private static final int MAX_REQUEST_ID_LENGTH = 120;
    private static final Pattern UNSAFE_CHARACTER = Pattern.compile("[^A-Za-z0-9._:-]");

    @Override
    protected void doFilterInternal(
            @NonNull HttpServletRequest request,
            @NonNull HttpServletResponse response,
            @NonNull FilterChain filterChain) throws ServletException, IOException {
        String requestId = normalizeRequestId(request.getHeader(RequestIdHolder.HEADER_NAME));
        if (requestId == null) {
            requestId = UUID.randomUUID().toString();
        }

        RequestIdHolder.bind(requestId);
        try {
            response.setHeader(RequestIdHolder.HEADER_NAME, requestId);
            filterChain.doFilter(request, response);
        } finally {
            RequestIdHolder.unbind();
        }
    }

    /**
     * The caller's id with {@code _} for each unsafe character; null when nothing else is left. Stripped again after
     * the cut, so a space there does not end the id as {@code _}.
     */
    private static String normalizeRequestId(String requestId) {
        String bounded = TextUtils.stripFormSpaces(
                TextUtils.safeTruncate(TextUtils.stripFormSpaces(requestId), MAX_REQUEST_ID_LENGTH));
        String safe = UNSAFE_CHARACTER.matcher(bounded).replaceAll("_");
        return safe.chars().allMatch(ch -> ch == '_') ? null : safe;
    }
}
