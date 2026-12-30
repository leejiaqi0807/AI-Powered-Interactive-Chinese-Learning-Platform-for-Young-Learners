package com.example.aichinese.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.transaction.CannotCreateTransactionException;

import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import tools.jackson.databind.ObjectMapper;

import com.nimbusds.jwt.JWTClaimsSet;

class JwtAuthenticationFilterTests {

    /** A session cannot be checked then: that is no failed sign-in, and the web app only knows the API's own answers. */
    @Test
    void anUnreachableDatabaseIsAnsweredAsAnOutage() throws Exception {
        JwtService jwtService = mock(JwtService.class);
        when(jwtService.extractAllClaims("token")).thenReturn(mock(JWTClaimsSet.class));
        when(jwtService.verifiedPrincipal(any())).thenThrow(new CannotCreateTransactionException("Connection is not available"));
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/students/home");
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer token");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        new JwtAuthenticationFilter(jwtService, new ObjectMapper()).doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(503);
        assertThat(response.getContentAsString()).contains(FriendlyErrorMessageResolver.SERVER_UNAVAILABLE);
        assertThat(chain.getRequest()).isNull();
    }
}
