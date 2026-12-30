package com.example.aichinese.service.learn;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.PlatformProperties;
import com.example.aichinese.config.SecurityProperties;
import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.dto.learn.HintPolicyDto;
import com.example.aichinese.entity.ServedHint;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.HintMode;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.repository.ServedHintRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.support.ConfigFixtures;

/** Unit tests for {@link HintPolicyService} and its {@link HintRunSigner} token signing rules. */
class HintPolicyServiceTests {

    private final SystemSettingRepository settingRepository = mock(SystemSettingRepository.class);
    private final LearningPlanRepository planRepository = mock(LearningPlanRepository.class);
    private final ServedHintRepository servedHintRepository = mock(ServedHintRepository.class);
    private final HintRunSigner runSigner = mock(HintRunSigner.class);
    private final AuditLogService auditLogService = mock(AuditLogService.class);
    private final StudentLearningAccessService accessService = mock(StudentLearningAccessService.class);
    private final CurrentAccount currentAccount = mock(CurrentAccount.class);
    private final LocalDateTime fixedNow = LocalDateTime.of(2026, 5, 1, 10, 0, 5);
    private final LearnClock clock = new LearnClock(
            new PlatformProperties("Asia/Singapore"),
            Clock.fixed(fixedNow.atZone(ZoneId.systemDefault()).toInstant(), ZoneId.systemDefault()));
    private final HintPolicyService service = new HintPolicyService(
            settingRepository, planRepository, servedHintRepository, runSigner, auditLogService, accessService, currentAccount, clock);

    @Test
    void anEndedAdminSessionCannotLockOrChangeTheHintPolicy() {
        var admin = mock(SecurityUserDetails.class);
        var expired = new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        when(currentAccount.lock(admin)).thenThrow(expired);
        var update = new HintPolicyDto.UpdateRequest(List.of(
                new HintPolicyDto.Level("HSK1", 20, 2),
                new HintPolicyDto.Level("HSK2", 35, 1),
                new HintPolicyDto.Level("HSK3", 45, 1)));

        assertThatThrownBy(() -> service.update(admin, update, "revision")).isSameAs(expired);
        verifyNoInteractions(settingRepository, auditLogService);
    }

    @Test
    void retryingAnAnsweredPracticeItemInTheSameRunRecordsAFreshPostAnswerHint() {
        StudentProfile student = new StudentProfile();
        student.setId(7L);
        student.setHintMode(HintMode.AUTOMATIC);
        String scope = "PRACTICE#LISTENING#3#";
        String itemRef = scope + "0";
        LocalDateTime startedAt = LocalDateTime.of(2026, 5, 1, 10, 0, 0);
        LocalDateTime lastAnswered = fixedNow;
        HintDto.Request request = new HintDto.Request("0", startedAt, "sig");
        List<HintDto.Step> ladder = List.of(
                new HintDto.Step(HintDto.Kind.LISTEN_SLOW, List.of(), List.of(), null, null, List.of()));

        when(runSigner.requireId(7L, scope, startedAt, "sig")).thenReturn("run-1");
        when(planRepository.findActivePlacement(student)).thenReturn(Optional.of(MandarinLevel.BEGINNER_1));
        when(settingRepository.findValueByKey(HintPolicyService.POLICY_KEY)).thenReturn(Optional.empty());
        when(servedHintRepository.usageForRun(7L, "run-1", scope + "%", itemRef))
                .thenReturn(new ServedHintRepository.RunUsage(1, lastAnswered))
                .thenReturn(new ServedHintRepository.RunUsage(1, lastAnswered.plusNanos(1000)));

        HintDto.Step firstRetryHint = service.practiceHint(student, scope, request, PracticeType.LISTENING, ladder, lastAnswered);
        HintDto.Step repeatedRetryHint = service.practiceHint(student, scope, request, PracticeType.LISTENING, ladder, lastAnswered);

        assertThat(firstRetryHint).isEqualTo(ladder.getFirst());
        assertThat(repeatedRetryHint).isEqualTo(ladder.getFirst());
        // Recorded once for the post-answer retry and strictly after lastAnswered even on the same microsecond tick.
        ArgumentCaptor<ServedHint> saved = ArgumentCaptor.forClass(ServedHint.class);
        verify(servedHintRepository).save(saved.capture());
        assertThat(saved.getValue().getCreatedAt()).isAfter(lastAnswered);
    }

    @Test
    void aStoredPolicyLoadsDelayAndHintsPerSet() {
        when(settingRepository.findValueByKey(HintPolicyService.POLICY_KEY))
                .thenReturn(Optional.of("HSK1:20:2;HSK2:35:1;HSK3:45:1"));

        var policy = service.policy();

        assertThat(policy.levels()).containsExactly(
                new HintPolicyDto.Level("HSK1", 20, 2),
                new HintPolicyDto.Level("HSK2", 35, 1),
                new HintPolicyDto.Level("HSK3", 45, 1));
    }

    @Test
    void runDiagnosticsKeepTheTimeButOmitTheSignature() {
        var run = new HintPolicyService.Run(fixedNow, "private-run-token");
        assertThat(run.toString()).contains(fixedNow.toString()).doesNotContain(run.signature());
    }

    @Test
    void twoCopiesOfTheSameLessonOpenedOnTheSameClockTickHaveDistinctRunIds() {
        SecurityProperties settings = ConfigFixtures.securityProperties("unit-test-hint-signing-key", 60_000L, false);
        HintRunSigner signer = new HintRunSigner(settings);
        LocalDateTime start = LocalDateTime.of(2026, 11, 21, 9, 0);
        String scope = "LESSON#42#";
        String first = signer.sign(7L, scope, start);
        String second = signer.sign(7L, scope, start);

        assertThat(signer.requireId(7L, scope, start, first)).isNotEqualTo(signer.requireId(7L, scope, start, second));
    }
}
