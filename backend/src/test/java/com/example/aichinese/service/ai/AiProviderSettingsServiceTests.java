package com.example.aichinese.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.dto.ai.AdminAiProvidersDto;
import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.Role;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.exception.FieldValidationException;
import com.example.aichinese.repository.AiFeatureConfigRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.PublicAuthRequestLimiter;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;

/**
 * The production rules of the admin AI providers page without a database: a saved base URL must be HTTPS to a host
 * that is public by name and by its resolved addresses, at save time and again when used, so "Test connection" never
 * connects to an internal service. Also the shape of the "Test connection" answer.
 */
class AiProviderSettingsServiceTests {

    private static final String KEY = "sk-test-key-abcd1234";
    private static final String PUBLIC_HOST_ONLY = "Enter an HTTPS address of a public host.";

    /** One name resolves to this machine, one to a public address; anything else does not resolve. */
    private static final AiAvailabilityService.HostResolver DNS = host -> switch (host) {
        case "loopback.example.test" -> new InetAddress[] { AiTestSupport.address(127, 0, 0, 1) };
        case "api.example.test" -> new InetAddress[] { AiTestSupport.publicAddress() };
        default -> throw new UnknownHostException(host);
    };

    private final AiFeatureConfigRepository configs = mock(AiFeatureConfigRepository.class);
    private final AiProviderClient providerClient = mock(AiProviderClient.class);
    private final AuditLogService auditLogService = mock(AuditLogService.class);
    private final PublicAuthRequestLimiter limiter = mock(PublicAuthRequestLimiter.class);
    private final SecurityUserDetails admin = new SecurityUserDetails(admin()).withSession(true, "session-1");

    @Test
    void underProdASaveToANonPublicBaseUrlIsRefusedBeforeAnythingIsStored() {
        AiProviderSettingsService service = service(List.of(), true);
        when(configs.findLocked(any())).thenReturn(Optional.empty());

        for (String url : List.of("https://loopback.example.test/v1", "https://10.0.0.5/v1", "http://localhost:11434")) {
            assertThatThrownBy(() -> service.update(admin, AiFeature.CHAT_TUTOR, customOpenAi(url), 0L))
                    .as(url)
                    .isInstanceOfSatisfying(FieldValidationException.class, refused -> assertThat(
                            refused.fieldErrors().get("apiBaseUrl")).containsExactly(PUBLIC_HOST_ONLY));
        }
        verify(configs, never()).saveAndFlush(any());
        verifyNoInteractions(auditLogService);
    }

    @Test
    void outsideProdALocalBaseUrlMayBeSaved() {
        AiProviderSettingsService service = service(List.of(), false);
        when(configs.findLocked(any())).thenReturn(Optional.empty());

        service.update(admin, AiFeature.CHAT_TUTOR, customOpenAi("https://loopback.example.test/v1"), 0L);

        verify(configs).saveAndFlush(any());
    }

    /** A host that resolved to a public address when saved and to this machine now is refused when used. */
    @Test
    void underProdTestConnectionNeverConnectsToAHostResolvingToThisMachine() {
        AiFeatureConfig saved = customRow("https://loopback.example.test/v1");
        AiProviderSettingsService service = service(List.of(saved), true);

        AdminAiProvidersDto.TestResponse tested = service.test(admin, AiFeature.CHAT_TUTOR);

        assertThat(tested).isEqualTo(new AdminAiProvidersDto.TestResponse(false, "The API base URL is not allowed.",
                null));
        verifyNoInteractions(providerClient);
    }

    /** One fixed sentence the page translates, and the provider's technical summary only when it did not answer. */
    @Test
    void testConnectionAnswersWithAFixedSentenceAndATechnicalDetail() {
        AiProviderSettingsService service = service(List.of(customRow("https://api.example.test/v1")), true);
        when(providerClient.generateText(any(), any()))
                .thenReturn(AiProviderResult.success("OK", 3))
                .thenReturn(AiProviderResult.failure("Provider answered with HTTP 401."))
                .thenThrow(new IllegalStateException("socket closed: private details"));

        assertThat(service.test(admin, AiFeature.CHAT_TUTOR)).isEqualTo(new AdminAiProvidersDto.TestResponse(true,
                "The provider answered. The connection works.", null));
        assertThat(service.test(admin, AiFeature.CHAT_TUTOR)).isEqualTo(new AdminAiProvidersDto.TestResponse(false,
                "The provider did not answer.", "Provider answered with HTTP 401."));
        assertThat(service.test(admin, AiFeature.CHAT_TUTOR)).isEqualTo(new AdminAiProvidersDto.TestResponse(false,
                "The provider did not answer.", AiGateway.PROVIDER_FAILED_ERROR));
        verify(limiter, times(3)).checkAiConnectionTestAllowed(1L);
    }

    @Test
    void everyProblemHasItsOwnTestSentence() {
        assertThat(Arrays.stream(AiFeatureProblem.values()).map(AiProviderSettingsService::problemMessage))
                .doesNotContainNull()
                .doesNotHaveDuplicates();
    }

    private AiProviderSettingsService service(List<AiFeatureConfig> rows, boolean production) {
        AiProperties properties = new AiProperties();
        properties.setEnableRealProvider(true);
        return new AiProviderSettingsService(configs, AiTestSupport.availability(properties, rows, production, DNS),
                AiTestSupport.cipher(), providerClient, auditLogService, mock(UserRepository.class),
                mock(SystemSettingRepository.class), limiter);
    }

    private static AdminAiProvidersDto.UpdateRequest customOpenAi(String url) {
        return new AdminAiProvidersDto.UpdateRequest(AiFeatureSource.CUSTOM, "openai", url, "test-model", null, KEY,
                null, null, null, null);
    }

    private static AiFeatureConfig customRow(String url) {
        AiFeatureConfig row = new AiFeatureConfig();
        row.setFeature(AiFeature.CHAT_TUTOR);
        row.setSource(AiFeatureSource.CUSTOM);
        row.setProvider("openai");
        row.setApiBaseUrl(url);
        row.setModelName("test-model");
        row.setSecretCiphertext(AiTestSupport.cipher().encrypt(KEY));
        row.setSecretHint(AiProviderSettingsService.hint(KEY));
        return row;
    }

    private static User admin() {
        Role role = new Role();
        role.setName(RoleName.ADMIN);
        User user = new User();
        user.setId(1L);
        user.setRoles(Set.of(role));
        return user;
    }
}
