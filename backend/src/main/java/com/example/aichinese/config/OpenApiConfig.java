package com.example.aichinese.config;

import java.util.List;

import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springdoc.core.customizers.PropertyCustomizer;
import org.springdoc.core.utils.SpringDocAnnotationsUtils;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;

import com.example.aichinese.dto.ai.AiChatResponse;
import com.example.aichinese.dto.auth.MaxUtf8Bytes;
import com.example.aichinese.dto.plan.PlanResponses.WeekTask;
import com.fasterxml.jackson.annotation.JsonSubTypes;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.Operation;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.License;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import jakarta.validation.constraints.AssertTrue;

@Configuration(proxyBeanMethods = false)
public class OpenApiConfig {

    private static final String BEARER_AUTH = "bearerAuth";
    private static final String REFRESH_COOKIE = "refreshCookie";
    private static final String LOGIN_ENDPOINT = "POST /api/v1/auth/login";

    /**
     * Ensures OpenAPI specs and Swagger UI stay disabled whenever the production profile is active.
     * Matches Spring Boot's {@code @ConditionalOnProperty} string semantics: anything other than exact
     * {@code "false"} (case-insensitive) leaves SpringDoc enabled.
     */
    public OpenApiConfig(Environment environment) {
        if (!ProductionProfiles.isActive(environment)) {
            return;
        }
        for (String property : List.of("springdoc.api-docs.enabled", "springdoc.swagger-ui.enabled")) {
            if (!"false".equalsIgnoreCase(environment.getProperty(property))) {
                throw new IllegalStateException(property + " must be false when the prod profile is active.");
            }
        }
    }

    @Bean
    public OpenAPI mandarinSparkOpenApi(SecurityProperties security) {
        return new OpenAPI()
                .info(new Info()
                        .title("MandarinSpark API")
                        .version("v1")
                        .description("MandarinSpark helps beginners learn Mandarin. Authenticate via "
                                + LOGIN_ENDPOINT + " and pass the returned token via the"
                                + " Authorize button (use just the raw JWT; the UI prefixes"
                                + " 'Bearer ' for you). Successful responses documented as application/json also support"
                                + " application/yaml and vendor media types ending in +json through the Accept header.")
                        .license(new License()
                                .name("Proprietary - UPM Final Year Project")
                                .url("https://www.upm.edu.my/")))
                .addSecurityItem(new SecurityRequirement().addList(BEARER_AUTH))
                .components(new Components()
                        .addSecuritySchemes(BEARER_AUTH, new SecurityScheme()
                                .type(SecurityScheme.Type.HTTP)
                                .scheme("bearer")
                                .bearerFormat("JWT")
                                .description("JWT issued by " + LOGIN_ENDPOINT))
                        .addSecuritySchemes(REFRESH_COOKIE, new SecurityScheme()
                                .type(SecurityScheme.Type.APIKEY)
                                .in(SecurityScheme.In.COOKIE)
                                .name(security.refreshTokenCookieName())
                                .description("HttpOnly session cookie sent by the browser when refreshing the access token.")));
    }

    @Bean
    public OpenApiCustomizer publicOperationSecurity() {
        return api -> api.getPaths().forEach((path, operations) -> {
            boolean publicRead = path.equals(SecurityConfig.HEALTH_PATH)
                    || path.startsWith(SecurityConfig.PUBLIC_API_ROOT + "/");
            if (publicRead && operations.getGet() != null) {
                operations.getGet().setSecurity(List.of());
            }
            if (operations.getPost() != null && SecurityConfig.PUBLIC_POST_ENDPOINTS.contains(path)) {
                operations.getPost().setSecurity(path.equals(RefreshCookieOriginFilter.REFRESH_PATH)
                        ? List.of(new SecurityRequirement().addList(REFRESH_COOKIE)) : List.of());
            }
        });
    }

    /**
     * Controllers let the service check the version against the current data and return 409. Binding it as
     * a mandatory Spring request parameter would return 400 first, including on unchanged editor retries.
     */
    @Bean
    public OpenApiCustomizer revisionChecks() {
        return api -> api.getPaths().forEach((path, operations) -> {
            String field = path.equals("/api/v1/admin/classes/{classId}") ? "detailsRevision" : "revision";
            describeRevision(operations.getPut(), false, "Send the saved " + field
                    + " when submitting changed values. Repeating the saved values makes no further edit.");
            if (path.equals("/api/v1/admin/ai/providers/apply-to-all")) {
                Operation copy = operations.getPost();
                describeRevision(copy, true, "Send the revision of the source feature selected by from.");
                copy.getRequestBody().setDescription("Map every target feature that will change to its saved revision."
                        + " A missing or stale entry prevents the entire copy.");
            } else {
                describeRevision(operations.getPost(), true,
                        "Send the revision returned when opening this activity or practice set.");
            }
        });
    }

    private static void describeRevision(Operation operation, boolean required, String description) {
        if (operation == null || operation.getParameters() == null) {
            return;
        }
        for (var parameter : operation.getParameters()) {
            if ("query".equals(parameter.getIn()) && "expectedRevision".equals(parameter.getName())) {
                parameter.required(required).description(description);
                operation.getResponses().addApiResponse("409", new ApiResponse()
                        .description("A required revision is missing or stale. Reload the saved data before retrying.")
                        .content(new Content().addMediaType("application/json", new MediaType()
                                .schema(new Schema<>().$ref("#/components/schemas/ApiResponseVoid")))));
            }
        }
    }

    /** Describe constraints that springdoc cannot infer from the validation annotations. */
    @Bean
    public PropertyCustomizer accountConstraints() {
        return (schema, type) -> {
            if (type.getCtxAnnotations() == null) {
                return schema;
            }
            for (var annotation : type.getCtxAnnotations()) {
                if (annotation instanceof MaxUtf8Bytes) {
                    // OpenAPI counts code points, so maxLength would misrepresent the BCrypt byte limit.
                    schema.setFormat("password");
                    schema.setWriteOnly(true);
                    schema.setDescription("At most " + MaxUtf8Bytes.BCRYPT_MAX_PASSWORD_BYTES + " bytes in UTF-8.");
                } else if (annotation instanceof AssertTrue) {
                    // @Schema(allowableValues = "true") emits a string instead of a boolean.
                    schema.setConst(true);
                }
            }
            return schema;
        };
    }

    /** Use the same discriminators as Jackson, without a cycle from each alternative back to the union. */
    @Bean
    public OpenApiCustomizer weekTaskSchema() {
        return api -> {
            var schemas = api.getComponents().getSchemas();
            Schema<?> task = schemas.get(WeekTask.class.getSimpleName());
            if (task == null) {
                return;
            }
            var discriminator = task.getDiscriminator();
            String field = discriminator.getPropertyName();
            for (var type : WeekTask.class.getAnnotation(JsonSubTypes.class).value()) {
                String name = type.value().getSimpleName();
                Schema<?> variant = schemas.get(name);
                // Springdoc generates allOf inheritance. The parent now refers to the child through oneOf.
                variant.getAllOf().removeIf(base -> "#/components/schemas/WeekTask".equals(base.get$ref()));
                variant.addProperty(field, new StringSchema()._const(type.name()));
                variant.addRequiredItem(field);

                String ref = "#/components/schemas/" + name;
                discriminator.mapping(type.name(), ref);
                task.addOneOfItem(new Schema<>().$ref(ref));
            }
        };
    }

    /** The complete event carries JSON inside a text stream, so springdoc cannot infer this schema from the handler. */
    @Bean
    public OpenApiCustomizer chatCompletionSchema() {
        return api -> SpringDocAnnotationsUtils.extractSchema(
                api.getComponents(), AiChatResponse.class, null, null, api.getSpecVersion());
    }
}
