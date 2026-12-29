package com.example.aichinese.repository;

import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

import com.example.aichinese.entity.DailyStreak;

import jakarta.persistence.LockModeType;

public interface DailyStreakRepository extends JpaRepository<DailyStreak, Long> {

    Optional<DailyStreak> findByStudentId(Long studentId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<DailyStreak> findLockedByStudentId(Long studentId);
}
