package com.example.aichinese.service.ai;

import static org.mockito.Mockito.mock;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.List;

import org.mockito.Mockito;
import org.springframework.web.client.RestClient;
import org.springframework.mock.env.MockEnvironment;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;
import com.example.aichinese.repository.AiFeatureConfigRepository;

import tools.jackson.databind.node.StringNode;

/** Provider settings, routes and responses for tests that run without external services. */
public final class AiTestSupport {

    private AiTestSupport() {
    }

    public static String completedOpenAiResponse(String text, int totalTokens) {
        return """
                {"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":%s}]}],
                 "usage":{"total_tokens":%s}}
                """.formatted(StringNode.valueOf(text), totalTokens);
    }

    public static AiProviderResult generate(AiProperties properties, AiProviderPrompt prompt) {
        try (var client = new AiProviderClient(properties, RestClient.builder(), com.example.aichinese.support.FixtureSupport.noBilling())) {
            return client.generateText(12L, target(properties), prompt);
        }
    }

    static AiCredentialCipher cipher() {
        return new AiCredentialCipher("UnitTestJwtSecretForAiCredentials0123456789");
    }

    /** {@code plaintext} as saved before JWT_SECRET changed: no longer readable. */
    public static String encryptedUnderAnotherSecret(String plaintext) {
        return new AiCredentialCipher("AnotherJwtSecretForTheSameServer0123456789").encrypt(plaintext);
    }

    /** The saved CUSTOM settings of a text or image feature, its key encrypted; null is a field left empty. */
    static AiFeatureConfig customRow(AiFeature feature, String provider, String baseUrl, String model, String effort,
            String apiKey) {
        AiFeatureConfig row = new AiFeatureConfig();
        row.setFeature(feature);
        row.setSource(AiFeatureSource.CUSTOM);
        row.setProvider(provider);
        row.setApiBaseUrl(baseUrl);
        row.setModelName(model);
        row.setEffort(effort);
        row.setSecretCiphertext(cipher().encrypt(apiKey));
        return row;
    }

    /** The settings with no saved row: every feature uses {@code properties} (DEFAULT). */
    public static AiAvailabilityService availability(AiProperties properties) {
        return availability(properties, List.of(), false);
    }

    /**
     * The settings with {@code rows} saved; {@code production} applies the prod rules to saved base URLs. Host names
     * resolve to a public address (no DNS lookup in unit tests).
     */
    public static AiAvailabilityService availability(AiProperties properties, List<AiFeatureConfig> rows,
            boolean production) {
        return availability(properties, rows, production, host -> new InetAddress[] { publicAddress() });
    }

    /** {@link #availability(AiProperties, List, boolean)} with the host names resolved by {@code resolver}. */
    public static AiAvailabilityService availability(AiProperties properties, List<AiFeatureConfig> rows,
            boolean production, AiAvailabilityService.HostResolver resolver) {
        AiFeatureConfigRepository repository = mock(AiFeatureConfigRepository.class);
        Mockito.when(repository.findAll()).thenReturn(rows);
        Mockito.when(repository.findById(Mockito.any())).thenAnswer(call -> rows.stream()
                .filter(row -> row.getFeature() == call.getArgument(0))
                .findFirst());
        MockEnvironment environment = new MockEnvironment();
        if (production) {
            environment.setActiveProfiles("prod");
        }
        return new AiAvailabilityService(properties, repository, cipher(), environment, resolver);
    }

    /** 93.184.215.14, a public address. */
    public static InetAddress publicAddress() {
        return address(93, 184, 215, 14);
    }

    public static InetAddress address(int a, int b, int c, int d) {
        try {
            return InetAddress.getByAddress(new byte[] { (byte) a, (byte) b, (byte) c, (byte) d });
        } catch (UnknownHostException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /**
     * The server configuration's target ({@code AI_PROVIDER}, {@code AI_API_KEY} and the rest) for the provider client
     * tests, without the route checks of {@link AiAvailabilityService}.
     */
    public static AiTextTarget target(AiProperties properties) {
        return new AiTextTarget(properties.getProvider(), properties.normalizedApiBaseUrl(),
                properties.getApiKey(), properties.getModelName(), properties.getEffort());
    }

    /** An available route of {@code feature} to {@code provider} and {@code model}. */
    public static AiRoute available(AiFeature feature, String provider, String model) {
        return new AiRoute(feature, null, provider, model,
                new AiTextTarget(provider, "anthropic".equals(provider) ? "https://api.anthropic.com" : "https://api.example.test", "test-key", model, null), null, null);
    }

    /** An available pronunciation route. */
    public static AiRoute availableSpeech() {
        return new AiRoute(AiFeature.PRONUNCIATION_CHECK, null, TencentPronunciationClient.PROVIDER, null, null,
                new TencentPronunciationClient.Credentials("test-id", "test-secret", "1251234567"), null);
    }
}
