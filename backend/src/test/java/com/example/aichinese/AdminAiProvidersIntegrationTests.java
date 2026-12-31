package com.example.aichinese;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.io.IOException;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.ai.AiProviderSettingsService;
import com.example.aichinese.service.ai.AiTestSupport;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.StubHttpServer;
import tools.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpExchange;

/**
 * The admin AI providers page end to end: settings per feature saved without a restart, the key encrypted and never
 * returned, revisions and retries, field errors, "use these settings for all text features", Off and Default keeping
 * the saved values, a key sealed under another JWT secret, the connection test, and the learner-facing status and
 * public settings following the saved settings. The server has no AI key of its own here; requests go to a stub.
 */
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@org.springframework.test.context.ActiveProfiles({"test","loopback"})
class AdminAiProvidersIntegrationTests extends ApiIntegrationTest {

    private static final String PROVIDERS = "/api/v1/admin/ai/providers";
    private static final String KEY = "sk-test-key-abcd1234";
    private static final String STALE =
            "These AI provider settings changed while you were editing. Reload the page to see the saved values.";
    private static final String KEY_AGAIN = "Enter the API key again: the provider or its address changed.";
    private static final List<String> AUTHORIZATIONS = new CopyOnWriteArrayList<>();
    private static StubHttpServer provider;

    @DynamicPropertySource
    static void stubProvider(DynamicPropertyRegistry registry) throws IOException {
        if (provider == null) {
            provider = StubHttpServer.start("/", AdminAiProvidersIntegrationTests::answer);
        }
        registry.add("app.ai.enable-real-provider", () -> "true");
        registry.add("app.ai.provider", () -> "openai");
        registry.add("app.ai.api-key", () -> "");
        registry.add("app.ai.api-key-file", () -> "");
    }

    @AfterAll
    static void stopProvider() {
        if (provider != null) {
            provider.close();
            provider = null;
        }
    }

    @BeforeEach
    @AfterEach
    void forgetSavedSettings() {
        jdbc.update("delete from ai_feature_configs");
        jdbc.update("delete from audit_logs where action_type like 'ADMIN_AI_PROVIDER%'");
        AUTHORIZATIONS.clear();
    }

    @Test
    void everyFeatureIsListedInOrderWithTheServerDefaults() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(api.authGet(PROVIDERS, admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.masterSwitchOn").value(true))
                .andExpect(jsonPath("$.data.serverDefaults.text.configured").value(false))
                .andExpect(jsonPath("$.data.serverDefaults.text.provider").value("openai"))
                .andExpect(jsonPath("$.data.serverDefaults.text.model").value("gpt-5.6-luna"))
                .andExpect(jsonPath("$.data.serverDefaults.text.imageCapable").value(true))
                .andExpect(jsonPath("$.data.serverDefaults.speech.configured").value(false))
                .andExpect(jsonPath("$.data.serverDefaults.video.configured").value(false))
                .andExpect(jsonPath("$.data.features[*].feature", contains("CHAT_TUTOR", "XIAOMEI_CONVERSATION",
                        "QUIZ_GENERATOR", "STORY_GENERATOR", "LEARNING_PLAN", "QUIZ_DRAFT", "HANDWRITING_CHECK",
                        "PRONUNCIATION_CHECK", "LIVE_VIDEO")))
                .andExpect(jsonPath("$.data.features[0].kind").value("TEXT"))
                .andExpect(jsonPath("$.data.features[0].source").value("DEFAULT"))
                .andExpect(jsonPath("$.data.features[0].revision").value(0))
                .andExpect(jsonPath("$.data.features[0].apiKeySet").value(false))
                .andExpect(jsonPath("$.data.features[0].status.available").value(false))
                .andExpect(jsonPath("$.data.features[0].status.problem").value("NOT_CONFIGURED"))
                .andExpect(jsonPath("$.data.features[6].kind").value("IMAGE"))
                .andExpect(jsonPath("$.data.features[8].status.problem").value("NOT_CONFIGURED"));
    }

    @Test
    void aSavedKeyIsEncryptedMaskedNeverReturnedAndUsedOnTheNextRequest() throws Exception {
        String admin = api.authorised(api.adminToken());
        MvcResult saved = mockMvc.perform(save(admin, "CHAT_TUTOR", 0, customOpenAi(KEY)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.features[0].source").value("CUSTOM"))
                .andExpect(jsonPath("$.data.features[0].revision").value(1))
                .andExpect(jsonPath("$.data.features[0].provider").value("openai"))
                .andExpect(jsonPath("$.data.features[0].apiBaseUrl").value(provider.baseUrl()))
                .andExpect(jsonPath("$.data.features[0].apiKeySet").value(true))
                .andExpect(jsonPath("$.data.features[0].apiKeyHint").value("…1234"))
                .andExpect(jsonPath("$.data.features[0].status.available").value(true))
                .andExpect(jsonPath("$.data.features[0].status.model").value("test-model"))
                .andExpect(jsonPath("$.data.features[0].updatedBy").isString())
                .andExpect(jsonPath("$.data.features[0].updatedAt").isString())
                .andReturn();
        assertThat(saved.getResponse().getContentAsString()).doesNotContain(KEY);
        MvcResult restored = mockMvc.perform(api.authGet(PROVIDERS, admin)).andExpect(status().isOk()).andReturn();
        assertThat(restored.getResponse().getContentAsString()).doesNotContain(KEY);
        assertThat(api.data(restored)).isEqualTo(api.data(saved));
        String stored = jdbc.queryForObject(
                "select secret_ciphertext from ai_feature_configs where feature = 'CHAT_TUTOR'", String.class);
        assertThat(stored).startsWith("v1:").doesNotContain(KEY);
        assertThat(auditDescriptions(AiProviderSettingsService.UPDATE_ACTION))
                .containsExactly("Admin set CHAT_TUTOR to CUSTOM (openai) with a new API key.");

        // Learners see only the features that can be used now; the privacy pages name the provider.
        String student = api.authorisedStudent(uniqueEmail("ai-providers-chat"));
        mockMvc.perform(api.authGet("/api/v1/ai/status", student))
                .andExpect(jsonPath("$.data.features.CHAT_TUTOR").value(true))
                .andExpect(jsonPath("$.data.features.QUIZ_GENERATOR").value(false));
        mockMvc.perform(get("/api/v1/public/platform-settings"))
                .andExpect(jsonPath("$.data.aiProviders[0]").value("openai"))
                .andExpect(jsonPath("$.data.aiProviders", hasSize(1)))
                .andExpect(jsonPath("$.data.textConversationAvailable").value(false))
                .andExpect(jsonPath("$.data.learningPlanAvailable").value(false))
                .andExpect(jsonPath("$.data.handwritingProvider").value(nullValue()))
                .andExpect(jsonPath("$.data.pronunciationAvailable").value(false))
                .andExpect(jsonPath("$.data.liveVideoDeploymentId").doesNotExist());

        JsonNode reply = api.chat(student, Map.of("message", "How do I say hello?", "languagePreference", "en"));
        assertThat(reply.path("status").asString()).isEqualTo("SUCCESS");
        assertThat(AUTHORIZATIONS).containsExactly("Bearer " + KEY);
        assertThat(jdbc.queryForMap("select provider_name, model_name from ai_usage_logs order by id desc limit 1"))
                .containsEntry("provider_name", "openai")
                .containsEntry("model_name", "test-model");

        // Its last four characters would give most of a short key away.
        MvcResult edited = mockMvc.perform(save(admin, "CHAT_TUTOR", 1, customOpenAi("sk-1234")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.features[0].apiKeyHint").value("…"))
                .andReturn();
        assertThat(api.read(PROVIDERS, admin)).isEqualTo(api.data(edited));
    }

    @Test
    void aRetryOfTheSameValuesSucceedsWithoutAuditWhileAStaleRevisionIsAConflict() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(save(admin, "QUIZ_DRAFT", 0, customOpenAi(KEY))).andExpect(status().isOk());
        var same = customOpenAi(" " + KEY + " ");
        same.put("provider", " OpenAI ");
        same.put("apiBaseUrl", provider.baseUrl() + "/ ");
        same.put("secretId", " ");
        mockMvc.perform(save(admin, "QUIZ_DRAFT", 0, same))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.features[5].revision").value(1));
        assertThat(auditDescriptions(AiProviderSettingsService.UPDATE_ACTION)).hasSize(1);

        Map<String, Object> otherModel = customOpenAi(null);
        otherModel.put("modelName", "other-model");
        mockMvc.perform(save(admin, "QUIZ_DRAFT", 0, otherModel))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(STALE));
        mockMvc.perform(save(admin, "QUIZ_DRAFT", 1, otherModel))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.features[5].revision").value(2))
                .andExpect(jsonPath("$.data.features[5].modelName").value("other-model"))
                .andExpect(jsonPath("$.data.features[5].apiKeySet").value(true));
        mockMvc.perform(api.authGet("/api/v1/admin/ai/quiz-draft/availability", admin))
                .andExpect(jsonPath("$.data.available").value(true));
    }

    @Test
    void invalidSettingsAreRefusedFieldByField() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0,
                        Map.of("source", "CUSTOM", "provider", "deepseek", "effort", "high")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.modelName[0]").value("Enter the model name for this provider."))
                .andExpect(jsonPath("$.fieldErrors.apiKey[0]").value("Enter the API key."))
                .andExpect(jsonPath("$.fieldErrors.effort[0]")
                        .value("Effort applies to Anthropic models only. Leave it empty."));
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0, Map.of("source", "CUSTOM", "provider", "openai",
                        "apiBaseUrl", "https://api.example.test/v1?token=x", "apiKey", "has space")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.apiBaseUrl").isArray())
                .andExpect(jsonPath("$.fieldErrors.apiKey[0]").value(containsString("without spaces")));
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0, Map.of("source", "CUSTOM", "provider", "openai-compatible",
                        "modelName", "llama3", "apiKey", KEY)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.apiBaseUrl[0]")
                        .value("Enter the API base URL of the OpenAI-compatible provider."));
        mockMvc.perform(save(admin, "HANDWRITING_CHECK", 0, Map.of("source", "CUSTOM", "provider", "deepseek",
                        "modelName", "deepseek-chat", "apiKey", KEY)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.provider[0]").value(containsString("read images")));
        mockMvc.perform(save(admin, "PRONUNCIATION_CHECK", 0, Map.of("source", "DEFAULT", "provider", "openai")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.provider[0]").value("This setting does not apply to this feature."));
        mockMvc.perform(save(admin, "LIVE_VIDEO", 0, Map.of("source", "CUSTOM", "deploymentId", "bad id!")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.deploymentId").isArray());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0, Map.of("provider", "openai")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.source").isArray());
        mockMvc.perform(save(admin, "NOT_A_FEATURE", 0, Map.of("source", "OFF")))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("select count(*) from ai_feature_configs", Long.class)).isZero();
    }

    /**
     * A saved key is only ever sent where it was entered for: another address, another provider at the same address,
     * or another provider after the feature was switched Off or to the server default all need the key again.
     */
    @Test
    void theSavedKeyIsOnlySentWhereItWasEntered() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0, customOpenAi(KEY))).andExpect(status().isOk());
        Map<String, Object> elsewhere = customOpenAi(null);
        elsewhere.put("apiBaseUrl", "http://127.0.0.1:9/v1");
        mockMvc.perform(save(admin, "CHAT_TUTOR", 1, elsewhere))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.apiKey[0]").value(KEY_AGAIN));

        Map<String, Object> otherProviderSameUrl = customOpenAi(null);
        otherProviderSameUrl.put("provider", "openai-compatible");
        mockMvc.perform(save(admin, "CHAT_TUTOR", 1, otherProviderSameUrl))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.apiKey[0]").value(KEY_AGAIN));

        mockMvc.perform(save(admin, "CHAT_TUTOR", 1, Map.of("source", "OFF"))).andExpect(status().isOk());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 2, Map.of("source", "CUSTOM", "provider", "anthropic")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.apiKey[0]").value(KEY_AGAIN));
        mockMvc.perform(save(admin, "CHAT_TUTOR", 2, Map.of("source", "DEFAULT"))).andExpect(status().isOk());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 3, Map.of("source", "CUSTOM", "provider", "deepseek",
                        "modelName", "deepseek-chat")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.apiKey[0]").value(KEY_AGAIN));

        // Back to where the key was entered: no key needed.
        mockMvc.perform(save(admin, "CHAT_TUTOR", 3, customOpenAi(null)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.features[0].status.available").value(true));
        assertThat(jdbc.queryForObject("select provider from ai_feature_configs where feature = 'CHAT_TUTOR'",
                String.class)).isEqualTo("openai");
    }

    /**
     * Admin A edits an outdated page while admin B has switched the provider: A is told to reload (409), not asked
     * for the key again because of a provider change A never made.
     */
    @Test
    void anOutdatedEditorIsToldToReloadBeforeAnyCheckOfTheSavedKey() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0, customOpenAi(KEY))).andExpect(status().isOk());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 1, Map.of("source", "CUSTOM", "provider", "anthropic",
                        "apiBaseUrl", provider.baseUrl(), "apiKey", "sk-ant-other-5678")))
                .andExpect(status().isOk());

        Map<String, Object> outdated = customOpenAi(null);
        outdated.put("modelName", "other-model");
        mockMvc.perform(save(admin, "CHAT_TUTOR", 1, outdated))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(STALE));
        // Errors in the outdated editor's own values are still its own to fix.
        outdated.put("modelName", "has space");
        mockMvc.perform(save(admin, "CHAT_TUTOR", 1, outdated))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.modelName").isArray())
                .andExpect(jsonPath("$.fieldErrors.apiKey").doesNotExist());
        assertThat(jdbc.queryForObject("select provider from ai_feature_configs where feature = 'CHAT_TUTOR'",
                String.class)).isEqualTo("anthropic");
    }

    @Test
    void offAndDefaultKeepTheSavedValuesSoSwitchingBackIsOneClick() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(save(admin, "STORY_GENERATOR", 0, customOpenAi(KEY))).andExpect(status().isOk());
        mockMvc.perform(save(admin, "STORY_GENERATOR", 1, Map.of("source", "OFF")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.features[3].source").value("OFF"))
                .andExpect(jsonPath("$.data.features[3].status.problem").value("OFF"))
                .andExpect(jsonPath("$.data.features[3].provider").value("openai"))
                .andExpect(jsonPath("$.data.features[3].apiKeySet").value(true));
        String student = api.authorisedStudent(uniqueEmail("ai-providers-off"));
        mockMvc.perform(api.authGet("/api/v1/ai/status", student))
                .andExpect(jsonPath("$.data.features.STORY_GENERATOR").value(false));

        mockMvc.perform(save(admin, "STORY_GENERATOR", 2, Map.of("source", "DEFAULT")))
                .andExpect(jsonPath("$.data.features[3].status.problem").value("NOT_CONFIGURED"));
        mockMvc.perform(save(admin, "STORY_GENERATOR", 3, customOpenAi(null)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.features[3].status.available").value(true));
        assertThat(auditDescriptions(AiProviderSettingsService.UPDATE_ACTION)).contains(
                "Admin set STORY_GENERATOR to OFF.", "Admin set STORY_GENERATOR to DEFAULT.",
                "Admin set STORY_GENERATOR to CUSTOM (openai).");
    }

    @Test
    void applyingToAllCannotOverwriteAnUnseenTargetChangeOrPartiallyCopy() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0, customOpenAi(KEY))).andExpect(status().isOk());
        Map<String, Long> revisions = targetVersions(AiFeature.CHAT_TUTOR, 0L);
        mockMvc.perform(save(admin, "HANDWRITING_CHECK", 0, customOpenAi("sk-other-1234")))
                .andExpect(status().isOk());

        String path = applyAll("CHAT_TUTOR", 1);
        mockMvc.perform(api.authPost(path, admin)).andExpect(status().isBadRequest());
        mockMvc.perform(api.jsonPost(path, admin, Map.of())).andExpect(status().isConflict());
        mockMvc.perform(api.jsonPost(path, admin, revisions))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(STALE));
        assertThat(jdbc.queryForObject("select count(*) from ai_feature_configs", Integer.class)).isEqualTo(2);
        assertThat(auditDescriptions(AiProviderSettingsService.APPLY_ALL_ACTION)).isEmpty();

        revisions.put("HANDWRITING_CHECK", 1L);
        mockMvc.perform(api.jsonPost(path, admin, revisions))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.copiedFeatureCount").value(6))
                .andExpect(jsonPath("$.data.features[6].revision").value(2));
        // A retry after a lost response has nothing left to overwrite.
        mockMvc.perform(api.jsonPost(path, admin, revisions))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.copiedFeatureCount").value(0))
                .andExpect(jsonPath("$.message").value("No AI provider settings needed to be copied."));
        mockMvc.perform(api.authGet(PROVIDERS, admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.copiedFeatureCount").doesNotHaveJsonPath());
        assertThat(auditDescriptions(AiProviderSettingsService.APPLY_ALL_ACTION)).hasSize(1);
    }

    /**
     * One feature's Custom settings copied to the text features: a feature switched Off stays off, the handwriting
     * check only gets a provider that reads images, and the copy is refused (409) once the source feature changed
     * after the admin confirmed it.
     */
    @Test
    void oneFeaturesSettingsCanBeUsedForEveryTextFeature() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(api.jsonPost(applyAll("CHAT_TUTOR", 0), admin, Map.of()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Save this feature with its own (Custom) settings first."));
        mockMvc.perform(save(admin, "STORY_GENERATOR", 0, Map.of("source", "OFF"))).andExpect(status().isOk());
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0, customOpenAi(KEY))).andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(PROVIDERS + "/apply-to-all?from=CHAT_TUTOR", admin, Map.of()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(STALE));
        mockMvc.perform(api.jsonPost(applyAll("CHAT_TUTOR", 0), admin, Map.of()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(STALE));
        assertThat(auditDescriptions(AiProviderSettingsService.APPLY_ALL_ACTION)).isEmpty();

        MvcResult applied = mockMvc.perform(api.jsonPost(applyAll("CHAT_TUTOR", 1), admin,
                        targetVersions(AiFeature.CHAT_TUTOR, 0L)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.copiedFeatureCount").value(5))
                .andReturn();
        JsonNode features = api.data(applied).path("features");
        for (JsonNode feature : features) {
            String name = feature.path("feature").asString();
            boolean copied = List.of("TEXT", "IMAGE").contains(feature.path("kind").asString())
                    && !"STORY_GENERATOR".equals(name);
            assertThat(feature.path("source").asString()).as(name)
                    .isEqualTo(copied ? "CUSTOM" : "STORY_GENERATOR".equals(name) ? "OFF" : "DEFAULT");
            assertThat(feature.path("apiKeySet").asBoolean()).as(name).isEqualTo(copied);
            assertThat(feature.path("status").path("available").asBoolean()).as(name).isEqualTo(copied);
        }
        assertThat(applied.getResponse().getContentAsString()).doesNotContain(KEY);
        assertThat(auditDescriptions(AiProviderSettingsService.APPLY_ALL_ACTION)).singleElement()
                .asString().contains("CHAT_TUTOR", "openai", "HANDWRITING_CHECK").doesNotContain("STORY_GENERATOR");
        // The privacy pages follow both the handwriting check and Xiaomei's independent text route.
        mockMvc.perform(get("/api/v1/public/platform-settings"))
                .andExpect(jsonPath("$.data.textConversationAvailable").value(true))
                .andExpect(jsonPath("$.data.learningPlanAvailable").value(true))
                .andExpect(jsonPath("$.data.handwritingProvider").value("openai"));

        // A text-only provider leaves the handwriting check as it was.
        mockMvc.perform(save(admin, "QUIZ_DRAFT", 1, Map.of("source", "CUSTOM", "provider", "deepseek",
                "apiBaseUrl", provider.baseUrl(), "modelName", "deepseek-chat", "apiKey", "sk-deepseek-5678")))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(applyAll("QUIZ_DRAFT", 2), admin,
                        targetVersions(AiFeature.QUIZ_DRAFT, 1L)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.copiedFeatureCount").value(4))
                .andExpect(jsonPath("$.data.features[0].provider").value("deepseek"))
                .andExpect(jsonPath("$.data.features[0].apiKeyHint").value("…5678"))
                .andExpect(jsonPath("$.data.features[3].source").value("OFF"))
                .andExpect(jsonPath("$.data.features[6].provider").value("openai"));
        mockMvc.perform(api.jsonPost(applyAll("PRONUNCIATION_CHECK", 0), admin, Map.of()))
                .andExpect(status().isBadRequest());
    }

    @Test
    void aKeySealedUnderAnotherJwtSecretMustBeEnteredAgain() throws Exception {
        LocalDateTime now = LocalDateTime.now();
        jdbc.update("""
                insert into ai_feature_configs (feature, source, provider, secret_ciphertext, secret_hint, version,
                    created_at, updated_at)
                values ('CHAT_TUTOR', 'CUSTOM', 'openai', ?, '…9999', 0, ?, ?)
                """, AiTestSupport.encryptedUnderAnotherSecret("sk-old-9999"), now, now);
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(api.authGet(PROVIDERS, admin))
                .andExpect(jsonPath("$.data.features[0].status.problem").value("KEY_UNREADABLE"))
                .andExpect(jsonPath("$.data.features[0].secretUnreadable").value(true))
                .andExpect(jsonPath("$.data.features[0].apiKeySet").value(true));
        // Switched off, the status names another problem. The card must still not offer to keep that key.
        jdbc.update("update ai_feature_configs set source = 'OFF' where feature = 'CHAT_TUTOR'");
        mockMvc.perform(api.authGet(PROVIDERS, admin))
                .andExpect(jsonPath("$.data.features[0].status.problem").value("OFF"))
                .andExpect(jsonPath("$.data.features[0].secretUnreadable").value(true));
        jdbc.update("update ai_feature_configs set source = 'CUSTOM' where feature = 'CHAT_TUTOR'");
        mockMvc.perform(save(admin, "CHAT_TUTOR", 1, Map.of("source", "CUSTOM", "provider", "openai")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.apiKey[0]")
                        .value("The saved key can no longer be read. Enter the API key again."));
        mockMvc.perform(api.authPost(PROVIDERS + "/CHAT_TUTOR/test", admin))
                .andExpect(jsonPath("$.data.ok").value(false))
                .andExpect(jsonPath("$.data.message")
                        .value("The saved key can no longer be read. Enter it again and save."));
    }

    @Test
    void theConnectionTestUsesTheSavedSettingsOutsideTheUsageLog() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(api.authPost(PROVIDERS + "/CHAT_TUTOR/test", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ok").value(false))
                .andExpect(jsonPath("$.data.message").value("The server default has no AI provider for this feature."))
                .andExpect(jsonPath("$.data.detail").value(nullValue()));
        mockMvc.perform(save(admin, "CHAT_TUTOR", 0, customOpenAi(KEY))).andExpect(status().isOk());
        long usageRows = jdbc.queryForObject("select count(*) from ai_usage_logs", Long.class);

        mockMvc.perform(api.authPost(PROVIDERS + "/CHAT_TUTOR/test", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ok").value(true))
                .andExpect(jsonPath("$.data.message").value("The provider answered. The connection works."))
                .andExpect(jsonPath("$.data.detail").value(nullValue()));
        assertThat(AUTHORIZATIONS).containsExactly("Bearer " + KEY);

        mockMvc.perform(save(admin, "CHAT_TUTOR", 1, customOpenAi("sk-wrong-key-0000"))).andExpect(status().isOk());
        mockMvc.perform(api.authPost(PROVIDERS + "/CHAT_TUTOR/test", admin))
                .andExpect(jsonPath("$.data.ok").value(false))
                .andExpect(jsonPath("$.data.message").value("The provider gave no usable answer. Check the API key, model and address."))
                .andExpect(jsonPath("$.data.detail").value("Provider answered with HTTP 401."));
        assertThat(jdbc.queryForObject("select count(*) from ai_usage_logs", Long.class)).isEqualTo(usageRows);
        mockMvc.perform(api.authPost(PROVIDERS + "/PRONUNCIATION_CHECK/test", admin)).andExpect(status().isBadRequest());
    }

    @Test
    void aConnectionTestCannotStartAfterTheBrowserSignsOut(
            @Autowired AuthService auth, @Autowired AiProviderSettingsService settings) throws Exception {
        mockMvc.perform(save(api.authorised(api.adminToken()), "CHAT_TUTOR", 0, customOpenAi(KEY))).andExpect(status().isOk());
        var browser = principalFor(ADMIN_EMAIL);
        auth.logout(browser);

        assertHttpError(() -> settings.test(browser, AiFeature.CHAT_TUTOR), 401);
        assertThat(AUTHORIZATIONS).isEmpty();
    }

    /** Each "Test connection" may be a paid provider call: a few per admin, then 429. */
    @Test
    void theConnectionTestIsLimitedPerAdmin() throws Exception {
        String email = uniqueEmail("ai-providers-tester");
        String learner = api.authorisedStudent(email);
        try (var ignored = temporaryAdminRole(user(email).getId())) {
            // Role changes never turn an old learner cookie into an administrator session.
            mockMvc.perform(api.authPost(PROVIDERS + "/CHAT_TUTOR/test", learner)).andExpect(status().isUnauthorized());
            String tester = api.login(email, com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD);
            for (int test = 0; test < 10; test++) {
                mockMvc.perform(api.authPost(PROVIDERS + "/CHAT_TUTOR/test", tester)).andExpect(status().isOk());
            }
            mockMvc.perform(api.authPost(PROVIDERS + "/CHAT_TUTOR/test", tester)).andExpect(status().isTooManyRequests());
            // Another admin's tests are counted on their own.
            mockMvc.perform(api.authPost(PROVIDERS + "/CHAT_TUTOR/test", api.authorised(api.adminToken()))).andExpect(status().isOk());
        }
    }

    @Test
    void pronunciationAndLiveVideoSettingsReachTheLearnerPages() throws Exception {
        String admin = api.authorised(api.adminToken());
        mockMvc.perform(save(admin, "PRONUNCIATION_CHECK", 0, Map.of("source", "CUSTOM", "secretId", "AKIDtest",
                        "secretKey", "tencent-secret-5555", "appId", "1251234567")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.features[7].secretId").value("AKIDtest"))
                .andExpect(jsonPath("$.data.features[7].appId").value("1251234567"))
                .andExpect(jsonPath("$.data.features[7].secretKeySet").value(true))
                .andExpect(jsonPath("$.data.features[7].secretKeyHint").value("…5555"))
                .andExpect(jsonPath("$.data.features[7].apiKeySet").value(false))
                .andExpect(jsonPath("$.data.features[7].status.available").value(true));
        mockMvc.perform(save(admin, "LIVE_VIDEO", 0, Map.of("source", "CUSTOM", "deploymentId", "d-123_live")))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/public/platform-settings"))
                .andExpect(jsonPath("$.data.pronunciationAvailable").value(true))
                .andExpect(jsonPath("$.data.liveVideoDeploymentId").value("d-123_live"))
                .andExpect(jsonPath("$.data.aiProviders").isEmpty());
        String student = api.authorisedStudent(uniqueEmail("ai-providers-speech"));
        mockMvc.perform(api.authGet("/api/v1/ai/status", student))
                .andExpect(jsonPath("$.data.features.PRONUNCIATION_CHECK").value(true))
                .andExpect(jsonPath("$.data.features.CHAT_TUTOR").value(false));

        // The browser makes the call itself, so the page tells the server: the admin sees it in AI usage.
        mockMvc.perform(api.jsonPost("/api/v1/ai/conversation/live-call", student, Map.of())).andExpect(status().isOk());
        mockMvc.perform(api.authGet("/api/v1/admin/ai/usage-logs?featureType=XIAOMEI_CONVERSATION", admin))
                .andExpect(jsonPath("$.data.items[0].status").value("SUCCESS"));
    }

    private MockHttpServletRequestBuilder save(String admin, String feature, long revision, Map<String, ?> body)
            throws Exception {
        return api.jsonPut(PROVIDERS + "/" + feature + "?expectedRevision=" + revision, admin, body);
    }

    private static Map<String, Long> targetVersions(AiFeature source, long revision) {
        Map<String, Long> revisions = new HashMap<>();
        for (AiFeature feature : AiFeature.values()) {
            if (feature.kind().textProvider() && feature != source) {
                revisions.put(feature.name(), revision);
            }
        }
        return revisions;
    }

    private static String applyAll(String from, long expectedRevision) {
        return PROVIDERS + "/apply-to-all?from=" + from + "&expectedRevision=" + expectedRevision;
    }

    private static Map<String, Object> customOpenAi(String apiKey) {
        Map<String, Object> body = new HashMap<>();
        body.put("source", "CUSTOM");
        body.put("provider", "openai");
        body.put("apiBaseUrl", provider.baseUrl());
        body.put("modelName", "test-model");
        body.put("apiKey", apiKey);
        return body;
    }

    private List<String> auditDescriptions(String action) {
        return jdbc.queryForList("select description from audit_logs where action_type = ? order by id", String.class,
                action);
    }

    /** Answers like the OpenAI Responses API for the test key only. */
    private static void answer(HttpExchange exchange) throws IOException {
        String authorization = exchange.getRequestHeaders().getFirst("Authorization");
        AUTHORIZATIONS.add(authorization);
        StubHttpServer.requestBody(exchange);
        if (!("Bearer " + KEY).equals(authorization)) {
            StubHttpServer.respond(exchange, 401, "{}");
            return;
        }
        StubHttpServer.respondJson(exchange, AiTestSupport.completedOpenAiResponse("OK. 你好 (nǐ hǎo) means hello.", 7));
    }
}
