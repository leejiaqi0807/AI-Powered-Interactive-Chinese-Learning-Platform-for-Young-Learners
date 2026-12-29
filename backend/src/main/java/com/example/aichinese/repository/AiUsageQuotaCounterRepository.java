package com.example.aichinese.repository;

import java.time.LocalDate;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

import com.example.aichinese.entity.AiUsageQuotaCounter;

import jakarta.persistence.LockModeType;

public interface AiUsageQuotaCounterRepository extends JpaRepository<AiUsageQuotaCounter, Long> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<AiUsageQuotaCounter> findLockedByUserId(Long userId);

    record DayCount(LocalDate usageDay, int dayCount) {
    }

    Optional<DayCount> findByUserIdAndUsageDayGreaterThanEqual(Long userId, LocalDate day);
}
