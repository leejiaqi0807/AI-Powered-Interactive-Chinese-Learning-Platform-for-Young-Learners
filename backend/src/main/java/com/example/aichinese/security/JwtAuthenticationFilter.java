package com.example.aichinese.security;

import java.io.IOException;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.lang.NonNull;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.util.StringUtils;
import org.springframework.web.filter.OncePerRequestFilter;

import com.example.aichinese.config.ApiErrorResponseWriter;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.util.ExceptionLogUtils;
import com.example.aichinese.util.RequestIdHolder;
import com.fasterxml.jackson.databind.ObjectMapper;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import lombok.RequiredArgsConstructor;

@RequiredArgsConstructor
public class JwtAuthenticationFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(JwtAuthenticationFilter.class);

    private static final String BEARER_PREFIX = "Bearer ";
    private static final WebAuthenticationDetailsSource DETAILS_SOURCE = new WebAuthenticationDetailsSource();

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
    protected void doFilterInternal(
            @NonNull HttpServletRequest request,
            @NonNull HttpServletResponse response,
            @NonNull FilterChain filterChain)
            throws ServletException, IOException {
        try {
            authenticate(request);
        } catch (CannotCreateTransactionException | DataAccessResourceFailureException exception) {
            // As GlobalExceptionHandler answers it: a session cannot be checked without the database.
            log.error("Database unreachable [requestId={}]: {}",
                    RequestIdHolder.currentOrDash(), ExceptionLogUtils.safeSummary(exception));
            ApiErrorResponseWriter.write(objectMapper, response, HttpStatus.SERVICE_UNAVAILABLE,
                    FriendlyErrorMessageResolver.SERVER_UNAVAILABLE);
            return;
        }
        filterChain.doFilter(request, response);
    }

    private void authenticate(HttpServletRequest request) {
        if (SecurityContextHolder.getContext().getAuthentication() != null) {
            return;
        }
        String token = extractBearerToken(request);
        if (token == null) {
            return;
        }

        Claims claims;
        try {
            claims = jwtService.extractAllClaims(token);
        } catch (JwtException | IllegalArgumentException exception) {
            log.debug("Rejecting unparsable bearer token: {}", exception.getClass().getSimpleName());
            return;
        }
        SecurityUserDetails principal = jwtService.verifiedPrincipal(claims);
        if (principal != null) {
            UsernamePasswordAuthenticationToken authenticationToken = new UsernamePasswordAuthenticationToken(
                    principal,
                    null,
                    principal.getAuthorities());
            authenticationToken.setDetails(DETAILS_SOURCE.buildDetails(request));
            SecurityContextHolder.getContext().setAuthentication(authenticationToken);
        }
    }
}
