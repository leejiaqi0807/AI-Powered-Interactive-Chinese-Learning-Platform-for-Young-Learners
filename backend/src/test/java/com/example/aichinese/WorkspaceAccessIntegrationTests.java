package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import java.util.EnumSet;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import com.example.aichinese.support.ApiIntegrationTest;

/** Verify the role boundary before MVC binding, independently of the implementation's filter matchers. */
class WorkspaceAccessIntegrationTests extends ApiIntegrationTest {

    private enum Access { PUBLIC, SIGNED_IN, STUDENT, ADMIN }

    private static final Set<String> PUBLIC_AUTH_ACTIONS = Set.of(
            "register/student", "login", "admin-recovery", "refresh", "forgot-password", "reset-password/check",
            "reset-password", "confirm-email", "confirm-signup-email", "admin-invite/check", "admin-invite/accept");

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlers;

    @Test
    void protectedOperationsRequireASessionAndWorkspaceOperationsRejectTheOtherRole() throws Exception {
        String learner = api.registerStudent(uniqueEmail("role-matrix"));
        String admin = api.adminToken();
        var scopes = EnumSet.noneOf(Access.class);
        for (var mapping : handlers.getHandlerMethods().keySet()) {
            for (var route : mapping.getPatternValues()) {
                if (!route.startsWith("/api/v1/")) continue;
                String template = route.replaceAll(":[^}]+(?=})", "");
                String fixture = template.replace("{type}", "flashcards").replace("{feature}", "CHAT_TUTOR")
                        .replaceAll("\\{[^}]+}", "1");
                assertThat(mapping.getMethodsCondition().getMethods()).as(template).isNotEmpty();
                for (var operation : mapping.getMethodsCondition().getMethods()) {
                    HttpMethod method = operation.asHttpMethod();
                    Access scope = access(method, template.substring("/api/v1/".length()));
                    scopes.add(scope);
                    if (scope != Access.PUBLIC) {
                        var anonymous = mockMvc.perform(request(method, fixture)).andReturn();
                        assertThat(anonymous.getResponse().getStatus()).as("Guest %s %s", method, template).isEqualTo(401);
                        assertThat(anonymous.getHandler()).as(template).isNull();
                    }
                    if (scope == Access.STUDENT || scope == Access.ADMIN) {
                        String other = scope == Access.ADMIN ? learner : admin;
                        var denied = mockMvc.perform(request(method, fixture)
                                .header(HttpHeaders.AUTHORIZATION, "Bearer " + other)).andReturn();
                        assertThat(denied.getResponse().getStatus())
                                .as("Wrong workspace %s %s", method, template).isEqualTo(403);
                        assertThat(denied.getHandler()).as(template).isNull();
                    }
                }
            }
        }
        assertThat(scopes).containsExactlyInAnyOrder(Access.values());
    }

    @Test
    void recoveryIsReachableWithoutASessionButNeverIssuesOneWithoutProof() throws Exception {
        var result = mockMvc.perform(api.jsonPost("/api/v1/auth/admin-recovery", null,
                java.util.Map.of("action", "FINISH"))).andReturn();
        assertThat(result.getHandler()).isNotNull();
        assertThat(result.getResponse().getStatus()).isEqualTo(403);
        assertThat(result.getResponse().getHeader(HttpHeaders.SET_COOKIE)).isNull();
        assertThat(result.getResponse().getContentAsString()).doesNotContain("manualKey", "recoveryCodes", "accessToken");
    }

    @Test
    void publicProbesExposeOnlyStatusAndDoNotOpenDiagnosticSubpaths() throws Exception {
        for (String probe : Set.of("live", "ready")) {
            var result = mockMvc.perform(request(HttpMethod.GET, "/api/v1/health/" + probe)).andReturn();
            assertThat(result.getHandler()).isNotNull();
            var response = result.getResponse();
            assertThat(response.getStatus()).as(probe).isEqualTo(200);
            assertThat(response.getContentAsString()).isEqualTo("{\"status\":\"UP\"}");
            assertThat(response.getHeader(HttpHeaders.CACHE_CONTROL)).contains("no-store");
            assertThat(response.getHeader(HttpHeaders.SET_COOKIE)).isNull();
        }
        for (String path : Set.of("health/metrics", "health/trace", "health/ready/details", "diagnostics")) {
            var denied = mockMvc.perform(request(HttpMethod.GET, "/api/v1/" + path)).andReturn();
            assertThat(denied.getResponse().getStatus()).as(path).isEqualTo(401);
            assertThat(denied.getHandler()).as(path).isNull();
        }
    }

    private static Access access(HttpMethod method, String path) {
        if (method == HttpMethod.GET && (Set.of("health", "health/live", "health/ready").contains(path)
                || path.startsWith("public/"))) return Access.PUBLIC;
        if (method == HttpMethod.POST && (path.equals("public/support")
                || (path.startsWith("auth/") && PUBLIC_AUTH_ACTIONS.contains(path.substring(5))))) return Access.PUBLIC;
        if (path.startsWith("admin/")) return Access.ADMIN;
        if (path.startsWith("ai/") || path.startsWith("students/") || path.startsWith("users/me/support"))
            return Access.STUDENT;
        if (path.startsWith("users/me/") || path.startsWith("notifications") || path.equals("auth/logout")
                || path.equals("auth/me")) return Access.SIGNED_IN;
        throw new AssertionError("Classify the workspace for " + method + " " + path);
    }
}
