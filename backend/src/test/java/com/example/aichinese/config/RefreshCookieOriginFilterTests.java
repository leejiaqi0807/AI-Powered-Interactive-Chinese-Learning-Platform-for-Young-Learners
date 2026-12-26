package com.example.aichinese.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Set;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import com.fasterxml.jackson.databind.ObjectMapper;

class RefreshCookieOriginFilterTests {

    /** The API's own origin, which is not one of the configured web app origins. */
    @ParameterizedTest
    @CsvSource({"http, 80, 403", "https, 443, 200"})
    void productionTrustsItsOwnOriginOverHttpsOnly(String scheme, int port, int expectedStatus) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", RefreshCookieOriginFilter.REFRESH_PATH);
        request.setScheme(scheme);
        request.setServerName("api.example.com");
        request.setServerPort(port);
        request.addHeader(HttpHeaders.ORIGIN, scheme + "://api.example.com");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        new RefreshCookieOriginFilter(new ObjectMapper(), Set.of("https://app.example.com"), true)
                .doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(expectedStatus);
        assertThat(chain.getRequest()).isSameAs(expectedStatus == 200 ? request : null);
    }
}
