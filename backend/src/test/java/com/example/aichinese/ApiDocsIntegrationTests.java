package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import com.example.aichinese.support.ApiIntegrationTest;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

class ApiDocsIntegrationTests extends ApiIntegrationTest {
    @Autowired @Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping routes;

    @ParameterizedTest
    @ValueSource(strings = {"/v3/api-docs", "/swagger-ui/index.html", "/swagger-ui.html"})
    void noPublicApiExplorer(String path) throws Exception {
        mockMvc.perform(get(path)).andExpect(status().is4xxClientError());
    }

    @ParameterizedTest
    @ValueSource(strings = {"POST /auth/login", "POST /auth/register/student", "POST /auth/logout",
            "POST /auth/refresh", "POST /auth/reset-password", "GET /auth/me", "POST /ai/chat/stream",
            "GET /users/me/privacy", "PUT /users/me/privacy/{purpose}", "POST /users/me/privacy/export"})
    void liveControllerContract(String expected) {
        var parts = expected.split(" ");
        assertThat(routes.getHandlerMethods().keySet()).filteredOn(mapping ->
                mapping.getPatternValues().contains("/api/v1" + parts[1]) &&
                mapping.getMethodsCondition().getMethods().stream().anyMatch(method -> method.name().equals(parts[0])))
                .hasSize(1);
    }
}
