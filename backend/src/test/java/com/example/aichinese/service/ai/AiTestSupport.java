package com.example.aichinese.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.List;
import java.util.concurrent.TimeUnit;

import org.mockito.Mockito;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.mock.env.MockEnvironment;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.repository.AiFeatureConfigRepository;

/** Builds the per-feature AI settings for unit tests: the server configuration, optionally with saved rows. */
public final class AiTestSupport {

    public static final String TEST_JWT_SECRET = "UnitTestJwtSecretForAiCredentials0123456789";

    private AiTestSupport() {
    }

    public static AiProviderResult generate(AiProperties properties, AiProviderPrompt prompt) {
        try (var client = new AiProviderClient(properties, new RestTemplateBuilder())) {
            return client.generateText(target(properties), prompt);
        }
    }

    /** A connection failure shares the same summary. The lower bound verifies the client waited for its deadline. */
    public static void assertProviderTimeout(AiProperties properties, AiProviderPrompt prompt) {
        properties.setTimeoutSeconds(1);
        long started = System.nanoTime();
        AiProviderResult result = generate(properties, prompt);
        long elapsedMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
        assertThat(result).isEqualTo(AiProviderResult.failure(AiProviderResult.PROVIDER_FAILED_ERROR));
        assertThat(elapsedMillis).as("provider call with a 1 s timeout").isBetween(900L, 5_000L);
    }

    public static AiCredentialCipher cipher() {
        return new AiCredentialCipher(TEST_JWT_SECRET);
    }

    public static AiCredentialCipher cipherWithDifferentSecret() {
        return new AiCredentialCipher("AnotherJwtSecretForTheSameServer0123456789");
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
                new AiTextTarget(provider, "https://api.example.test", "test-key", model, null), null, null);
    }

    /** An available pronunciation route. */
    public static AiRoute availableSpeech() {
        return new AiRoute(AiFeature.PRONUNCIATION_CHECK, null, TencentPronunciationClient.PROVIDER, null, null,
                new TencentPronunciationClient.Credentials("test-id", "test-secret", "1251234567"), null);
    }

    public static AiRoute unavailable(AiFeature feature, AiFeatureProblem problem, String provider, String model) {
        return AiRoute.unavailable(feature, problem, provider, model);
    }
}
