package com.example.aichinese.service.ai;

import static com.example.aichinese.service.ai.AiTestSupport.customRow;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.dto.ai.AdminAiProvidersDto;
import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;

/**
 * Each AI feature's effective settings: the server configuration (DEFAULT, or never saved), the saved settings
 * (CUSTOM, key decrypted) or none (OFF), under the master switch.
 */
class AiAvailabilityServiceTests {

    /** The addresses of the host names used here; any other name does not resolve. */
    private static final Map<String, InetAddress[]> DNS = Map.of(
            "loopback.example.test", new InetAddress[] { AiTestSupport.address(127, 0, 0, 1) },
            "internal.example.test", new InetAddress[] { AiTestSupport.address(10, 0, 0, 5) },
            "mixed.example.test", new InetAddress[] { AiTestSupport.publicAddress(),
                    AiTestSupport.address(169, 254, 169, 254) },
            "public.example.test", new InetAddress[] { AiTestSupport.publicAddress() });

    /** The host names {@link #lookUp} was asked for. */
    private final List<String> lookups = new ArrayList<>();

    @Test
    void featuresNeverSavedUseTheServerConfiguration() {
        AiAvailabilityService service = AiTestSupport.availability(serverDefaults());

        AiRoute chat = service.resolve(AiFeature.CHAT_TUTOR);
        assertThat(chat.available()).isTrue();
        assertThat(chat.text()).isEqualTo(new AiTextTarget("openai", "https://api.openai.com/v1", "server-key",
                "gpt-5.6-luna", "low"));
        assertThat(service.resolve(AiFeature.PRONUNCIATION_CHECK).problem()).isEqualTo(AiFeatureProblem.NOT_CONFIGURED);
        assertThat(service.resolve(AiFeature.LIVE_VIDEO).problem()).isEqualTo(AiFeatureProblem.NOT_CONFIGURED);
        assertThat(service.serverDefaults(service.serverText())).isEqualTo(new AdminAiProvidersDto.ServerDefaults(
                new AdminAiProvidersDto.TextDefaults(true, "openai", "gpt-5.6-luna", true),
                new AdminAiProvidersDto.Configured(false), new AdminAiProvidersDto.Configured(false)));

        AiProperties noKey = serverDefaults();
        noKey.setApiKey(null);
        assertThat(AiTestSupport.availability(noKey).resolve(AiFeature.QUIZ_DRAFT).problem())
                .isEqualTo(AiFeatureProblem.NOT_CONFIGURED);
    }

    @Test
    void aLookupReadsTheServerKeyOnceAndTheNextLookupSeesChanges() {
        AiProperties properties = spy(serverDefaults());
        properties.setApiKey(null);
        var service = AiTestSupport.availability(properties);
        assertThat(service.resolveAll().values()).noneMatch(AiRoute::available);
        verify(properties).getApiKey();

        properties.setApiKey("replacement");
        assertThat(service.resolveAll().values()).filteredOn(route -> route.feature().kind().textProvider())
                .isNotEmpty()
                .allSatisfy(route -> assertThat(route.text().apiKey()).isEqualTo("replacement"));
        verify(properties, times(2)).getApiKey();
    }

    @Test
    void customSettingsRouteEachFeatureToItsOwnProviderKeyAndModel() {
        AiFeatureConfig story = customRow(AiFeature.STORY_GENERATOR, "anthropic", null, null, "high", "sk-ant-story-1234");
        AiFeatureConfig plan = customRow(AiFeature.LEARNING_PLAN, "deepseek", null, "deepseek-chat", null, "sk-deep-5678");
        AiAvailabilityService service = AiTestSupport.availability(serverDefaults(), List.of(story, plan), false);

        AiRoute storyRoute = service.resolve(AiFeature.STORY_GENERATOR);
        assertThat(storyRoute.text()).isEqualTo(new AiTextTarget(
                "anthropic", "https://api.anthropic.com", "sk-ant-story-1234", "claude-opus-5-5", "high"));
        assertThat(service.resolve(AiFeature.LEARNING_PLAN).text()).isEqualTo(new AiTextTarget(
                "deepseek", "https://api.deepseek.com", "sk-deep-5678", "deepseek-chat", null));
        assertThat(service.resolve(AiFeature.CHAT_TUTOR).text().apiKey()).isEqualTo("server-key");
        // SDD T26: what the server knows about availability never carries the API key.
        assertThat(storyRoute + " " + storyRoute.text()).doesNotContain("sk-ant");
    }

    @Test
    void offAndTheMasterSwitchMakeFeaturesUnavailable() {
        AiFeatureConfig off = new AiFeatureConfig();
        off.setFeature(AiFeature.CHAT_TUTOR);
        off.setSource(AiFeatureSource.OFF);
        AiProperties properties = serverDefaults();
        AiAvailabilityService service = AiTestSupport.availability(properties, List.of(off), false);
        assertThat(service.resolve(AiFeature.CHAT_TUTOR).problem()).isEqualTo(AiFeatureProblem.OFF);
        assertThat(service.resolve(AiFeature.QUIZ_GENERATOR).available()).isTrue();

        properties.setEnableRealProvider(false);
        assertThat(service.resolveAll().values()).hasSize(AiFeature.values().length).allSatisfy(route -> {
            assertThat(route.available()).isFalse();
            assertThat(route.problem()).isEqualTo(AiFeatureProblem.MASTER_SWITCH_OFF);
            assertThat(route.text()).isNull();
        });
        assertThat(service.masterSwitchOn()).isFalse();
    }

    @Test
    void whileTheMasterSwitchIsOffNoKeyIsReadAndNoHostIsLookedUp() {
        AiProperties properties = spy(new AiProperties());
        var row = customRow(AiFeature.CHAT_TUTOR, "anthropic", "https://public.example.test", null, null, "test-key");
        var service = AiTestSupport.availability(properties, List.of(row), true, this::lookUp);

        // A request still names its provider and model in the usage log.
        assertThat(service.resolve(AiFeature.STORY_GENERATOR)).isEqualTo(AiRoute.unavailable(
                AiFeature.STORY_GENERATOR, AiFeatureProblem.MASTER_SWITCH_OFF, "openai", "gpt-5.6-luna"));
        assertThat(service.resolve(AiFeature.CHAT_TUTOR)).isEqualTo(AiRoute.unavailable(
                AiFeature.CHAT_TUTOR, AiFeatureProblem.MASTER_SWITCH_OFF, "anthropic", "claude-opus-5-5"));
        // The learner's status line and the public health check.
        assertThat(service.resolveAll().values()).hasSize(AiFeature.values().length)
                .allMatch(route -> route.problem() == AiFeatureProblem.MASTER_SWITCH_OFF);
        assertThat(service.anyTextFeatureAvailable()).isFalse();
        verify(properties, never()).getApiKey();
        assertThat(lookups).isEmpty();
    }

    @Test
    void aKeySavedUnderAnotherJwtSecretIsUnreadable() {
        AiFeatureConfig row = customRow(AiFeature.CHAT_TUTOR, "openai", null, null, null, "unused");
        row.setSecretCiphertext(AiTestSupport.encryptedUnderAnotherSecret("sk-old"));
        AiAvailabilityService service = AiTestSupport.availability(serverDefaults(), List.of(row), false);

        AiRoute route = service.resolve(AiFeature.CHAT_TUTOR);
        assertThat(route.problem()).isEqualTo(AiFeatureProblem.KEY_UNREADABLE);
        assertThat(route.unavailableReason()).contains("JWT_SECRET");
    }

    @Test
    void handwritingNeedsAProviderThatReadsImages() {
        AiAvailabilityService openAi = AiTestSupport.availability(serverDefaults());
        assertThat(openAi.resolve(AiFeature.HANDWRITING_CHECK).available()).isTrue();

        AiProperties deepseek = serverDefaults();
        deepseek.setProvider("deepseek");
        deepseek.setModelName("deepseek-chat");
        AiAvailabilityService service = AiTestSupport.availability(deepseek);
        assertThat(service.resolve(AiFeature.CHAT_TUTOR).available()).isTrue();
        assertThat(service.resolve(AiFeature.HANDWRITING_CHECK).problem()).isEqualTo(AiFeatureProblem.NO_IMAGE_SUPPORT);
    }

    @Test
    void savedBaseUrlsFollowTheProductionRules() {
        AiFeatureConfig local = customRow(AiFeature.CHAT_TUTOR, "openai-compatible", "http://localhost:11434/v1", "llama3",
                null, "sk-local-1234");
        AiFeatureConfig missing = customRow(AiFeature.QUIZ_DRAFT, "openai-compatible", null, "llama3", null, "sk-local-1234");

        AiAvailabilityService development = AiTestSupport.availability(serverDefaults(), List.of(local, missing), false);
        assertThat(development.resolve(AiFeature.CHAT_TUTOR).text().baseUrl()).isEqualTo("http://localhost:11434/v1");
        assertThat(development.resolve(AiFeature.QUIZ_DRAFT).problem()).isEqualTo(AiFeatureProblem.INVALID_URL);

        AiAvailabilityService production = AiTestSupport.availability(serverDefaults(), List.of(local), true);
        assertThat(production.resolve(AiFeature.CHAT_TUTOR).problem()).isEqualTo(AiFeatureProblem.INVALID_URL);
    }

    /** An OpenAI-compatible host has no endpoint of its own: without AI_API_BASE_URL its key goes nowhere. */
    @Test
    void anOpenAiCompatibleServerDefaultWithoutABaseUrlIsNotSentToOpenAi() {
        AiProperties compatible = serverDefaults();
        compatible.setProvider("openai-compatible");
        compatible.setModelName("llama3");
        assertThat(compatible.getApiBaseUrl()).isNull();

        var service = AiTestSupport.availability(compatible);
        AiRoute route = service.resolve(AiFeature.CHAT_TUTOR);
        assertThat(route.problem()).isEqualTo(AiFeatureProblem.INVALID_URL);
        assertThat(route.text()).isNull();
        assertThat(service.serverDefaults(service.serverText()).text().configured()).isFalse();
    }

    /**
     * Under the prod profile a saved host name that resolves to a loopback, private or other non-public address is
     * refused like an address literal, so no key (and no "Test connection") reaches an internal service. An unresolved
     * name is refused as well: the feature is not advertised and uses none of a learner's quota.
     */
    @Test
    void underProdASavedHostResolvingToANonPublicAddressIsRefused() {
        AiAvailabilityService production = AiTestSupport.availability(serverDefaults(), List.of(
                customRow(AiFeature.CHAT_TUTOR, "openai", "https://loopback.example.test/v1", null, null, "test-key"),
                customRow(AiFeature.QUIZ_DRAFT, "openai", "https://mixed.example.test/v1", null, null, "test-key"),
                customRow(AiFeature.QUIZ_GENERATOR, "openai", "https://missing.example.test/v1", null, null, "test-key"),
                customRow(AiFeature.STORY_GENERATOR, "openai", "https://public.example.test/v1", null, null, "test-key")),
                true, this::lookUp);

        assertThat(List.of(AiFeature.CHAT_TUTOR, AiFeature.QUIZ_DRAFT, AiFeature.QUIZ_GENERATOR)).allSatisfy(feature -> {
            AiRoute refused = production.resolve(feature);
            assertThat(refused.problem()).isEqualTo(AiFeatureProblem.INVALID_URL);
            assertThat(refused.text()).isNull();
        });
        assertThat(production.resolve(AiFeature.STORY_GENERATOR).text().baseUrl())
                .isEqualTo("https://public.example.test/v1");
        assertThat(production.customUrlAllowed("https://internal.example.test")).isFalse();
        assertThat(production.customUrlAllowed("https://10.0.0.5")).isFalse();
    }

    @Test
    void hostsAreLookedUpOnlyForSavedAddressesAndOnlyUnderProd() {
        var rows = List.of(
                customRow(AiFeature.CHAT_TUTOR, "openai", "https://loopback.example.test/v1", null, null, "test-key"));
        AiAvailabilityService production = AiTestSupport.availability(serverDefaults(), rows, true, this::lookUp);
        // The server default is the operator's configuration, checked at startup: never looked up.
        assertThat(production.resolve(AiFeature.LEARNING_PLAN).available()).isTrue();
        assertThat(lookups).isEmpty();

        // Health stops at the first available text feature, here the server default for Xiaomei.
        assertThat(production.anyTextFeatureAvailable()).isTrue();
        assertThat(lookups).containsExactly("loopback.example.test");
        lookups.clear();

        AiAvailabilityService development = AiTestSupport.availability(serverDefaults(), rows, false, this::lookUp);
        assertThat(development.resolve(AiFeature.CHAT_TUTOR).available()).isTrue();
        assertThat(development.customUrlAllowed("https://internal.example.test")).isTrue();
        assertThat(lookups).isEmpty();
    }

    @Test
    void pronunciationAndLiveVideoUseTheirSavedCredentials() {
        AiFeatureConfig speech = new AiFeatureConfig();
        speech.setFeature(AiFeature.PRONUNCIATION_CHECK);
        speech.setSource(AiFeatureSource.CUSTOM);
        speech.setAccessId("AKIDtest");
        speech.setAppId("1251234567");
        speech.setSecretCiphertext(AiTestSupport.cipher().encrypt("tencent-secret-key"));
        AiFeatureConfig video = new AiFeatureConfig();
        video.setFeature(AiFeature.LIVE_VIDEO);
        video.setSource(AiFeatureSource.CUSTOM);
        video.setDeploymentId("d-123");
        AiAvailabilityService service = AiTestSupport.availability(serverDefaults(), List.of(speech, video), false);

        AiRoute pronunciation = service.resolve(AiFeature.PRONUNCIATION_CHECK);
        assertThat(pronunciation.speech())
                .isEqualTo(new TencentPronunciationClient.Credentials("AKIDtest", "tencent-secret-key", "1251234567"));
        assertThat(pronunciation.provider()).isEqualTo("tencent-soe");
        assertThat(service.resolve(AiFeature.LIVE_VIDEO).deploymentId()).isEqualTo("d-123");

        video.setDeploymentId(null);
        assertThat(service.resolve(AiFeature.LIVE_VIDEO).problem()).isEqualTo(AiFeatureProblem.MISSING_CREDENTIALS);
    }

    private InetAddress[] lookUp(String host) throws UnknownHostException {
        lookups.add(host);
        InetAddress[] addresses = DNS.get(host);
        if (addresses == null) {
            throw new UnknownHostException(host);
        }
        return addresses;
    }

    private static AiProperties serverDefaults() {
        AiProperties properties = new AiProperties();
        properties.setEnableRealProvider(true);
        properties.setApiKey("server-key");
        return properties;
    }
}
