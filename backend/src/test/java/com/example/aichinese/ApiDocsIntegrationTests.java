package com.example.aichinese;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;

import com.example.aichinese.config.SecurityProperties;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.entity.enums.SupportDeliveryStatus;
import com.example.aichinese.support.ApiIntegrationTest;
import tools.jackson.databind.JsonNode;

class ApiDocsIntegrationTests extends ApiIntegrationTest {

    @Autowired
    private SecurityProperties security;

    @Test
    void servesApiDefinitionAndSwaggerUiOutsideProduction() throws Exception {
        mockMvc.perform(get("/v3/api-docs"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.paths['/api/v1/auth/login'].post").exists())
                .andExpect(jsonPath("$.paths['/api/v1/ai/chat/stream'].post").exists())
                .andExpect(jsonPath("$.paths['/api/v1/ai/chat/history'].get").exists())
                .andExpect(jsonPath("$.paths['/api/v1/ai/chat/history'].delete").exists())
                .andExpect(jsonPath("$.components.securitySchemes.bearerAuth.scheme").value("bearer"));

        mockMvc.perform(get("/swagger-ui/index.html"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_HTML))
                .andExpect(content().string(containsString("swagger-ui-bundle.js")));
    }

    @Test
    void describesTheRecordEachEndpointActuallyReadsOrReturns() throws Exception {
        JsonNode document = apiDocument();
        JsonNode paths = document.required("paths");

        JsonNode login = document.requiredAt("/components/schemas/LoginRequest");
        assertTrue(login.required("required").valueStream().anyMatch(field -> "email".equals(field.stringValue(null))));
        assertEquals("email", login.requiredAt("/properties/email/format").stringValue(null));
        assertEquals(150, login.requiredAt("/properties/email/maxLength").intValue());

        JsonNode registration = document.requiredAt("/components/schemas/RegisterStudentRequest");
        assertTrue(registration.required("required").valueStream().anyMatch(field -> "consent".equals(field.stringValue(null))));
        assertEquals(objectMapper.valueToTree(true), registration.requiredAt("/properties/consent/const"));

        JsonNode check = responseData(document, paths.required("/api/v1/ai/practice-checks").required("post"));
        assertTrue(check.required("properties").has("check"));
        assertEquals(objectMapper.valueToTree(AiRequestStatus.values()), check.requiredAt("/properties/status/enum"));

        JsonNode list = paths.required("/api/v1/admin/learning-path/level-check-questions").required("get");
        JsonNode page = responseData(document, list);
        JsonNode row = component(document, page.requiredAt("/properties/items/items"));
        assertTrue(row.required("properties").has("difficulty"));

        JsonNode activity = paths.required("/api/v1/admin/lessons/{lessonId}/activities").required("post");
        JsonNode input = jsonRequest(document, activity);
        assertEquals(20, input.requiredAt("/properties/cards/maxItems").intValue());

        for (String path : List.of("/api/v1/admin/lessons/{lessonId}", "/api/v1/students/classes/lessons/{lessonId}")) {
            JsonNode lesson = responseData(document, paths.required(path).required("get"));
            JsonNode quiz = component(document, lesson.requiredAt("/properties/quiz"));
            assertTrue(quiz.required("properties").has("id"));
        }
        JsonNode watch = paths.required("/api/v1/students/classes/lessons/{lessonId}/video/watched");
        assertTrue(watch.requiredAt("/post/parameters").valueStream()
                .anyMatch(param -> "videoId".equals(param.path("name").stringValue(null)) && param.path("required").asBoolean()));

        JsonNode weekTask = document.requiredAt("/components/schemas/WeekTask");
        assertEquals(5, weekTask.required("oneOf").size());
        assertEquals("kind", weekTask.requiredAt("/discriminator/propertyName").stringValue(null));
        assertEquals(5, weekTask.requiredAt("/discriminator/mapping").size());
        assertTrue(weekTask.requiredAt("/discriminator/mapping").has("CLASS_NEXT"));

        JsonNode auditParams = paths.required("/api/v1/admin/audit-logs").requiredAt("/get/parameters");
        assertTrue(hasQueryParam(auditParams, "keyword"));
        assertTrue(hasQueryParam(auditParams, "actionType"));
        JsonNode usageParams = paths.required("/api/v1/admin/ai/usage-logs").requiredAt("/get/parameters");
        assertTrue(hasQueryParam(usageParams, "featureType"));
        assertTrue(hasQueryParam(usageParams, "status"));
    }

    @Test
    void responseAlternativesCanBeDistinguishedFromTheirJsonFields() throws Exception {
        JsonNode document = apiDocument();
        JsonNode schemas = document.requiredAt("/components/schemas");
        JsonNode week = schemas.required("WeekTask");
        JsonNode kinds = week.requiredAt("/discriminator/mapping");
        for (JsonNode choice : week.required("oneOf")) {
            JsonNode variant = component(document, choice);
            String kind = variant.requiredAt("/properties/kind/const").stringValue(null);
            assertEquals(choice.required("$ref"), kinds.required(kind));
            assertTrue(variant.required("required").valueStream().anyMatch(field -> "kind".equals(field.stringValue(null))));
            assertFalse(variant.path("allOf").valueStream()
                    .anyMatch(base -> "#/components/schemas/WeekTask".equals(base.path("$ref").stringValue(null))));
        }

        // These are the same fields the lesson player uses to distinguish a session from a result.
        assertTrue(schemas.requiredAt("/QuizSession/required").valueStream()
                .anyMatch(field -> "answers".equals(field.stringValue(null))));
        assertTrue(schemas.requiredAt("/QuizResult/required").valueStream()
                .anyMatch(field -> "submittedAt".equals(field.stringValue(null))));
    }

    @Test
    void documentsTheMinimumLengthForNewPasswordsOnly() throws Exception {
        JsonNode schemas = apiDocument().requiredAt("/components/schemas");
        for (String path : List.of("/RegisterStudentRequest/properties/password",
                "/AcceptAdminInviteRequest/properties/password", "/ResetPasswordRequest/properties/password",
                "/ChangePasswordRequest/properties/newPassword")) {
            JsonNode password = schemas.requiredAt(path);
            assertEquals(8, password.path("minLength").asInt(), path);
            assertEquals("password", password.path("format").asString(), path);
            assertTrue(password.path("writeOnly").asBoolean(), path);
            assertTrue(password.path("description").asString().contains("72 bytes in UTF-8"), path);
        }
        assertTrue(schemas.requiredAt("/LoginRequest/properties/password").path("minLength").asInt() < 8);
        assertTrue(schemas.requiredAt("/ChangePasswordRequest/properties/currentPassword").path("minLength").asInt() < 8);
    }

    @Test
    void documentsMultipartRequirementsWithoutHidingTheGeneratedFields() throws Exception {
        JsonNode document = apiDocument();
        JsonNode video = multipartProperties(document, "/api/v1/admin/lessons/{lessonId}/video", "title", "file");
        assertEquals("binary", video.requiredAt("/file/format").stringValue(null));
        assertEquals("date-time", video.requiredAt("/expectedUpdatedAt/format").stringValue(null));

        JsonNode check = multipartProperties(document, "/api/v1/ai/practice-checks", "type", "targetText", "file");
        assertEquals("binary", check.requiredAt("/file/format").stringValue(null));
        assertEquals(100, check.requiredAt("/targetText/maxLength").intValue());

        String tickets = "/api/v1/users/me/support";
        JsonNode ticket = multipartProperties(document, tickets, "topic", "subject", "message");
        assertEquals("binary", ticket.requiredAt("/screenshot/format").stringValue(null));

        JsonNode reply = multipartProperties(document, tickets + "/{number}/replies", "body", "operationId");
        assertEquals("uuid", reply.requiredAt("/operationId/format").stringValue(null));
        assertEquals("binary", reply.requiredAt("/screenshot/format").stringValue(null));
        assertEquals(4000, reply.requiredAt("/body/maxLength").intValue());
    }

    @Test
    void documentsTheFieldsClientsUseToRetryAndDetectStaleChanges() throws Exception {
        JsonNode document = apiDocument();
        JsonNode paths = document.required("paths");
        JsonNode account = responseData(document, paths.required("/api/v1/users/me/account").required("get"));
        assertTrue(account.required("properties").has("pendingChangeId"));
        assertFalse(account.required("properties").has("pendingChange"));
        assertTrue(hasQueryParam(paths.required("/api/v1/users/me/email-change").requiredAt("/delete/parameters"),
                "expectedChangeId"));

        String classes = "/api/v1/students/classes";
        JsonNode join = paths.required(classes + "/{classId}/join").required("post");
        assertTrue(hasQueryParam(join.required("parameters"), "requestId"));
        JsonNode enrolment = responseData(document, join);
        assertTrue(enrolment.required("properties").has("id"));
        assertTrue(enrolment.required("properties").has("requestId"));
        assertTrue(hasQueryParam(paths.required(classes + "/{classId}/leave").requiredAt("/post/parameters"),
                "expectedEnrolmentId"));
        String attempt = classes + "/quiz-attempts/{attemptId}";
        JsonNode save = paths.required(attempt + "/answers").required("put");
        JsonNode clear = paths.required(attempt + "/answers/{questionId}").required("delete");
        for (JsonNode operation : List.of(save, clear)) {
            assertTrue(hasQueryParam(operation.required("parameters"), "expectedUpdatedAt"));
            JsonNode change = responseData(document, operation);
            assertTrue(change.required("properties").has("questionId"));
            JsonNode slot = component(document, change.requiredAt("/properties/replayState/items"));
            assertTrue(slot.required("properties").has("answerText"));
            assertFalse(slot.required("properties").has("correctAnswer"));
        }
        JsonNode submit = paths.required(attempt + "/submit").required("post");
        assertFalse(submit.required("requestBody").path("required").asBoolean());
        JsonNode answers = jsonRequest(document, submit).requiredAt("/properties/expectedAnswers/items");
        assertTrue(component(document, answers).required("properties").has("questionId"));

        JsonNode check = paths.required("/api/v1/students/practice/{type}/sets/{setId}/check").required("post");
        assertTrue(hasQueryParam(check.required("parameters"), "operationId"));
        assertTrue(hasQueryParam(check.required("parameters"), "expectedRevision"));
        assertTrue(jsonRequest(document, check).required("properties").has("itemKey"));
        assertTrue(responseData(document, check).required("properties").has("correctAnswer"));
    }

    @Test
    void documentsRequiredSubmissionVersionsAndConditionalEditorChecks() throws Exception {
        JsonNode paths = apiDocument().required("paths");
        int submissions = 0;
        int editors = 0;
        for (JsonNode path : paths) {
            for (String method : List.of("post", "put")) {
                JsonNode operation = path.path(method);
                for (JsonNode param : operation.path("parameters")) {
                    if (!"expectedRevision".equals(param.path("name").stringValue(null))) {
                        continue;
                    }
                    boolean submission = method.equals("post");
                    assertEquals(submission, param.required("required").asBoolean(),
                            operation.required("operationId").asString());
                    String description = param.required("description").asString();
                    if (submission) {
                        assertTrue(description.contains("revision"));
                        submissions++;
                    } else {
                        assertTrue(description.contains("changed values"));
                        editors++;
                    }
                    JsonNode conflict = operation.requiredAt("/responses/409/content")
                            .required(MediaType.APPLICATION_JSON_VALUE).required("schema");
                    assertEquals("#/components/schemas/ApiResponseVoid", conflict.required("$ref").asString());
                }
            }
        }
        assertEquals(8, submissions);
        assertEquals(6, editors);
        JsonNode classParams = paths.required("/api/v1/admin/classes/{classId}").requiredAt("/put/parameters");
        assertTrue(classParams.valueStream().anyMatch(param ->
                "expectedRevision".equals(param.path("name").stringValue(null))
                        && param.path("description").asString("").contains("detailsRevision")));
        JsonNode bulk = paths.required("/api/v1/admin/ai/providers/apply-to-all").required("post");
        assertTrue(bulk.requiredAt("/requestBody/required").asBoolean());
        assertTrue(bulk.requiredAt("/requestBody/description").asString().contains("every target"));
    }

    @Test
    void distinguishesNestedAdminRecordsWithTheSameJavaName() throws Exception {
        JsonNode document = apiDocument();
        JsonNode paths = document.required("paths");
        JsonNode providers = paths.required("/api/v1/admin/ai/providers");
        JsonNode feature = paths.required("/api/v1/admin/ai/providers/{feature}");
        JsonNode hints = paths.required("/api/v1/admin/ai/hints");
        JsonNode invite = paths.required("/api/v1/admin/admin-invites/{id}");

        JsonNode settings = responseData(document, providers.required("get"));
        JsonNode row = component(document, settings.requiredAt("/properties/features/items"));
        JsonNode status = component(document, row.requiredAt("/properties/status"));
        assertTrue(status.required("properties").has("available"));
        assertTrue(responseData(document, invite.required("get")).required("properties").has("state"));
        assertTrue(responseData(document, hints.required("get")).required("properties").has("levels"));
        var provider = jsonRequest(document, feature.required("put")).required("properties");
        for (String key : List.of("apiKey", "secretKey")) {
            assertTrue(provider.required(key).required("writeOnly").asBoolean());
            assertEquals("password", provider.required(key).required("format").stringValue(null));
        }
        assertEquals(3, jsonRequest(document, hints.required("put")).requiredAt("/properties/levels/maxItems").intValue());
    }

    @Test
    void distinguishesAdminSupportMessagesFromTheLearnersCopy() throws Exception {
        JsonNode document = apiDocument();
        JsonNode paths = document.required("paths");
        JsonNode admin = responseData(document, paths.required("/api/v1/admin/support/{id}").required("get"));
        JsonNode message = component(document, admin.requiredAt("/properties/messages/items"));
        JsonNode fields = message.required("properties");
        assertTrue(fields.has("authorName"));
        assertEquals(objectMapper.valueToTree(SupportDeliveryStatus.values()), fields.requiredAt("/deliveryStatus/enum"));
        JsonNode attachment = component(document, fields.required("attachment")).required("properties");
        assertTrue(attachment.has("fileName"));
        assertTrue(attachment.has("fileSize"));

        JsonNode learner = responseData(document, paths.required("/api/v1/users/me/support/{number}").required("get"));
        JsonNode copy = component(document, learner.requiredAt("/properties/messages/items")).required("properties");
        assertTrue(copy.has("hasScreenshot"));
        assertFalse(copy.has("authorName"));
        assertFalse(copy.has("deliveryStatus"));
        assertFalse(copy.has("attachment"));
    }

    private static JsonNode jsonRequest(JsonNode document, JsonNode operation) {
        return component(document, operation.required("requestBody").required("content")
                .required(MediaType.APPLICATION_JSON_VALUE).required("schema"));
    }

    private static JsonNode multipartProperties(JsonNode document, String path, String... requiredFields) {
        JsonNode operation = document.required("paths").required(path).required("post");
        JsonNode fields = operation.required("requestBody").required("content")
                .required(MediaType.MULTIPART_FORM_DATA_VALUE).required("schema").required("properties");
        String description = operation.path("description").asString();
        for (String field : requiredFields) {
            assertTrue(fields.has(field), path + " missing " + field);
            assertTrue(description.contains("`" + field + "`"), path + " does not explain " + field);
        }
        return fields;
    }

    private static boolean hasQueryParam(JsonNode parameters, String name) {
        for (JsonNode param : parameters) {
            if ("query".equals(param.path("in").stringValue(null)) && name.equals(param.path("name").stringValue(null))) {
                return true;
            }
        }
        return false;
    }

    @Test
    void describesStreamFramesSeparatelyFromHttpErrors() throws Exception {
        JsonNode document = apiDocument();
        String path = "/api/v1/ai/chat/stream";
        JsonNode responses = document.required("paths").required(path).requiredAt("/post/responses");
        JsonNode stream = responses.requiredAt("/200/content").required(MediaType.TEXT_EVENT_STREAM_VALUE);
        assertEquals("string", stream.requiredAt("/schema/type").stringValue(null));
        JsonNode completion = document.requiredAt("/components/schemas/AiChatResponse/properties");
        assertTrue(completion.has("aiResponse"));
        assertEquals(objectMapper.valueToTree(AiRequestStatus.values()), completion.requiredAt("/status/enum"));

        JsonNode error = responses.requiredAt("/default/content").required(MediaType.APPLICATION_JSON_VALUE);
        assertTrue(component(document, error.required("schema")).required("properties").has("fieldErrors"));
        mockMvc.perform(post(path).accept(MediaType.TEXT_EVENT_STREAM).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"message\":\"Hello\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.success").value(false));
    }

    @Test
    void describesCsvDownloadsAndStoredFilesInTheirActualFormats() throws Exception {
        JsonNode paths = apiDocument().required("paths");
        assertEquals("binary", downloadFormat(paths, "/api/v1/admin/audit-logs/export", "text/csv"));
        assertEquals("binary", downloadFormat(paths, "/api/v1/admin/ai/usage-logs/export", "text/csv"));
        for (String path : List.of("/api/v1/admin/support/attachments/{messageId}",
                "/api/v1/users/me/support/{number}/attachments/{messageId}",
                "/api/v1/students/classes/lessons/{lessonId}/video/{videoId}/stream",
                "/api/v1/admin/lessons/{lessonId}/video/{videoId}/stream")) {
            assertEquals("binary", downloadFormat(paths, path, MediaType.ALL_VALUE));
            JsonNode responses = paths.required(path).requiredAt("/get/responses");
            JsonNode partial = responses.requiredAt("/206/content");
            assertTrue(partial.has(MediaType.ALL_VALUE));
            assertTrue(partial.has("multipart/byteranges"));
            assertTrue(responses.requiredAt("/416/headers").has("Content-Range"));
            assertTrue(responses.required("416").path("content").isEmpty());
        }
    }

    @Test
    void distinguishesPublicOperationsFromBearerAndRefreshCookieAuthentication() throws Exception {
        JsonNode document = apiDocument();
        JsonNode paths = document.required("paths");
        assertTrue(paths.required("/api/v1/auth/login").requiredAt("/post/security").isEmpty());
        assertTrue(paths.required("/api/v1/public/classes").requiredAt("/get/security").isEmpty());
        assertTrue(paths.required("/api/v1/health").requiredAt("/get/security").isEmpty());
        assertTrue(document.requiredAt("/security/0").has("bearerAuth"));
        assertFalse(paths.required("/api/v1/auth/me").required("get").has("security"));

        JsonNode refresh = paths.required("/api/v1/auth/refresh").required("post");
        assertEquals(1, refresh.required("security").size());
        assertTrue(refresh.requiredAt("/security/0").has("refreshCookie"));
        JsonNode cookie = document.requiredAt("/components/securitySchemes/refreshCookie");
        assertEquals("cookie", cookie.required("in").stringValue(null));
        assertEquals(security.refreshTokenCookieName(), cookie.required("name").stringValue(null));
    }

    private JsonNode apiDocument() throws Exception {
        var response = mockMvc.perform(get("/v3/api-docs")).andExpect(status().isOk()).andReturn().getResponse();
        return objectMapper.readTree(response.getContentAsByteArray());
    }

    private static JsonNode responseData(JsonNode document, JsonNode operation) {
        JsonNode schema = operation.requiredAt("/responses/200/content")
                .required(MediaType.APPLICATION_JSON_VALUE).required("schema");
        return component(document, component(document, schema).requiredAt("/properties/data"));
    }

    private static String downloadFormat(JsonNode paths, String path, String mediaType) {
        return paths.required(path).requiredAt("/get/responses/200/content").required(mediaType)
                .requiredAt("/schema/format").stringValue(null);
    }

    private static JsonNode component(JsonNode document, JsonNode reference) {
        return document.requiredAt(reference.required("$ref").stringValue(null).substring(1));
    }
}
