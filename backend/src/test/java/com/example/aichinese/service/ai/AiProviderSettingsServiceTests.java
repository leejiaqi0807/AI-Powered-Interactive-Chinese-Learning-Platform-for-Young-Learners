package com.example.aichinese.service.ai;

import static com.example.aichinese.support.TestPrincipals.userWithRoles;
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

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.dto.ai.AdminAiProvidersDto;
import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.exception.FieldValidationException;
import com.example.aichinese.repository.AiFeatureConfigRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.security.PublicAuthRequestLimiter;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.DatabaseHealthProbe;
import com.example.aichinese.service.TransactionRunner;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.support.TestTransactions;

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

    private final CurrentAccount currentAccount = mock(CurrentAccount.class);
    private final AiFeatureConfigRepository configs = mock(AiFeatureConfigRepository.class);
    private final AiProviderClient providerClient = mock(AiProviderClient.class);
    private final AuditLogService auditLogService = mock(AuditLogService.class);
    private final PublicAuthRequestLimiter limiter = mock(PublicAuthRequestLimiter.class);
    private final SecurityUserDetails admin = new SecurityUserDetails(userWithRoles(1L, RoleName.ADMIN), true, "session-1");

    @Test
    void savingSnapshotsTheSettingsUnderLockAndResolvesHostsOutsideTheTransaction() {
        var row = customRow("https://api.example.test/v1");
        var service = service(List.of(row), true);
        when(configs.findLocked(AiFeature.CHAT_TUTOR)).thenReturn(Optional.empty());
        when(configs.findAllWithEditor()).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
            return List.of(row);
        });

        var response = service.update(admin, AiFeature.CHAT_TUTOR, customOpenAi(row.getApiBaseUrl()), 0L);

        assertThat(response.features().getFirst().status().available()).isTrue();
        verify(configs).saveAndFlush(any());
        verify(currentAccount).lock(admin);
    }

    @Test
    void endedSessionsCannotSaveOrCopySettings() {
        AiProviderSettingsService service = service(List.of(), false);
        var expired = new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        when(currentAccount.lock(admin)).thenThrow(expired);

        assertThatThrownBy(() -> service.update(admin, AiFeature.CHAT_TUTOR,
                customOpenAi("https://api.example.test/v1"), 0L)).isSameAs(expired);
        assertThatThrownBy(() -> service.applyToAll(admin, AiFeature.CHAT_TUTOR, 0L, null)).isSameAs(expired);
        verifyNoInteractions(configs, auditLogService);
    }

    @Test
    void underProdASaveToANonPublicBaseUrlIsRefusedBeforeAnythingIsStored() {
        AiProviderSettingsService service = service(List.of(), true);
        when(configs.findLocked(any())).thenReturn(Optional.empty());

        for (String url : List.of("https://loopback.example.test/v1", "https://10.0.0.5/v1",
                "http://localhost:11434", "https://missing.example.test/v1")) {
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

    /** One fixed sentence the page translates, and the provider's technical summary only when it gave no usable answer. */
    @Test
    void testConnectionAnswersWithAFixedSentenceAndATechnicalDetail() {
        AiProviderSettingsService service = service(List.of(customRow("https://api.example.test/v1")), true);
        when(providerClient.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any()))
                .thenReturn(AiProviderResult.success("OK", 3))
                .thenReturn(AiProviderResult.failure("Provider answered with HTTP 401."));

        assertThat(service.test(admin, AiFeature.CHAT_TUTOR)).isEqualTo(new AdminAiProvidersDto.TestResponse(true,
                "The provider answered. The connection works.", null));
        assertThat(service.test(admin, AiFeature.CHAT_TUTOR)).isEqualTo(new AdminAiProvidersDto.TestResponse(false,
                "The provider gave no usable answer. Check the API key, model and address.", "Provider answered with HTTP 401."));
        verify(limiter, times(2)).checkAiConnectionTestAllowed(1L);
    }

    @Test
    void connectionTestNeedsAnAnswerTheLearnerCouldRead() {
        var service = service(List.of(customRow("https://api.example.test/v1")), true);
        when(providerClient.generateText(org.mockito.ArgumentMatchers.anyLong(), any(), any())).thenReturn(AiProviderResult.success("\u200B<|im_end|>", 2));

        assertThat(service.test(admin, AiFeature.CHAT_TUTOR)).isEqualTo(new AdminAiProvidersDto.TestResponse(false,
                "The provider gave no usable answer. Check the API key, model and address.", AiProviderResult.EMPTY_REPLY_ERROR));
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
        var availability = AiTestSupport.availability(properties, rows, production, host -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            return DNS.resolve(host);
        });
        return new AiProviderSettingsService(configs, availability, AiTestSupport.cipher(), providerClient,
                auditLogService, currentAccount, mock(SystemSettingRepository.class), limiter,
                mock(DatabaseHealthProbe.class), new TransactionRunner(TestTransactions.manager()));
    }

    private static AdminAiProvidersDto.UpdateRequest customOpenAi(String url) {
        return new AdminAiProvidersDto.UpdateRequest(AiFeatureSource.CUSTOM, "openai", url, "test-model", null, KEY,
                null, null, null, null);
    }

    private static AiFeatureConfig customRow(String url) {
        return AiTestSupport.customRow(AiFeature.CHAT_TUTOR, "openai", url, "test-model", null, KEY);
    }
}
