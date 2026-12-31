package com.example.aichinese.security;

import java.io.IOException;

import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.jspecify.annotations.NonNull;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.util.StringUtils;
import org.springframework.web.filter.OncePerRequestFilter;

import com.example.aichinese.config.ApiErrorResponseWriter;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.util.RequestIdHolder;
import tools.jackson.databind.ObjectMapper;

import com.nimbusds.jwt.JWTClaimsSet;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@Slf4j
@RequiredArgsConstructor
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private static final String BEARER_PREFIX = "Bearer ";

    private final JwtService jwtService;
    private final ObjectMapper objectMapper;

    static String extractBearerToken(HttpServletRequest request) {
        String authHeader = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (!StringUtils.hasText(authHeader)) {
            return null;
        }
        String trimmed = authHeader.stripLeading();
        if (!trimmed.regionMatches(true, 0, BEARER_PREFIX, 0, BEARER_PREFIX.length())) {
            return null;
        }
        String token = trimmed.substring(BEARER_PREFIX.length()).strip();
        return token.isEmpty() ? null : token;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String root = request.getContextPath() + "/api/v1/health/";
        return (root + "live").equals(request.getRequestURI()) || (root + "ready").equals(request.getRequestURI());
    }

    @Override
    protected void doFilterInternal(
            @NonNull HttpServletRequest request,
            @NonNull HttpServletResponse response,
            @NonNull FilterChain filterChain)
            throws ServletException, IOException {
        try {
            authenticate(request);
        } catch (CannotCreateTransactionException | DataAccessResourceFailureException exception) {
            // As GlobalExceptionHandler answers it: a session cannot be checked without the database.
            com.example.aichinese.observability.Signals.record("db_failure", 0, "unavailable");
            log.error("Database unreachable [requestId={}]: {}",
                    RequestIdHolder.currentOrDash(), exception.getClass().getSimpleName());
            ApiErrorResponseWriter.write(objectMapper, response, HttpStatus.SERVICE_UNAVAILABLE,
                    FriendlyErrorMessageResolver.SERVER_UNAVAILABLE);
            return;
        }
        filterChain.doFilter(request, response);
    }

    private void authenticate(HttpServletRequest request) {
        String token = extractBearerToken(request);
        if (token == null) {
            return;
        }

        JWTClaimsSet claims;
        try {
            claims = jwtService.extractAllClaims(token);
        } catch (IllegalArgumentException exception) {
            log.debug("Rejecting unparsable bearer token: {}", exception.getClass().getSimpleName());
            return;
        }
        SecurityUserDetails principal = jwtService.verifiedPrincipal(claims);
        if (principal != null) {
            SecurityContextHolder.getContext().setAuthentication(
                    new UsernamePasswordAuthenticationToken(principal, null, principal.getAuthorities()));
        }
    }
}
