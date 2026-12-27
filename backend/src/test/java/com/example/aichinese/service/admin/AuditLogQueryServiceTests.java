package com.example.aichinese.service.admin;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.PlatformProperties;
import com.example.aichinese.dto.audit.AuditEntryResponse;
import com.example.aichinese.repository.AuditLogRepository;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.learn.LearnClock;

import jakarta.persistence.EntityManager;

/**
 * Verifies that exported CSV timestamps align with platform-day filters when the platform timezone differs from the
 * JVM's default timezone.
 */
class AuditLogQueryServiceTests {

    @Test
    void csvExportWritesTimestampsInPlatformZoneWithExplicitOffset() {
        Instant instant = Instant.parse("2026-06-15T16:30:00Z");
        LocalDateTime serverLocal = LocalDateTime.ofInstant(instant, ZoneId.systemDefault());
        // Choose the side of the date line opposite the server, regardless of the JVM time zone.
        boolean nextDay = serverLocal.toLocalDate().equals(LocalDate.of(2026, 6, 16));
        String platformZone = nextDay ? "Pacific/Pago_Pago" : "Pacific/Kiritimati";
        String expectedTime = nextDay ? "2026-06-15 05:30:00-11:00" : "2026-06-16 06:30:00+14:00";
        LearnClock clock = new LearnClock(new PlatformProperties(platformZone));

        AuditLogQueryService service = new AuditLogQueryService(
                mock(AuditLogRepository.class), mock(AuditLogService.class), mock(CurrentAccount.class),
                clock, mock(EntityManager.class));
        var row = new AuditEntryResponse(
                1L, "LOGIN", 1L, "Admin", "admin@example.com", "Admin", "admin@example.com", 1L, null, "Signed in.",
                serverLocal);
        String csv = service.renderCsv(List.of(row));
        assertThat(csv).startsWith("Time,Action,Category,Actor,Actor email,Target,Target email,Reason,Description\r\n");
        assertThat(csv).contains("\r\n" + expectedTime + ",LOGIN,");
    }
}
