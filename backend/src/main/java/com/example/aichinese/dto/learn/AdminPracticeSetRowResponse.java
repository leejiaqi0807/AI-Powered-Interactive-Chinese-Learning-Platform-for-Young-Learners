package com.example.aichinese.dto.learn;

import java.time.LocalDateTime;

import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.PracticeType;

/** A row of the admin Practice library. */
public record AdminPracticeSetRowResponse(
        Long id,
        PracticeType type,
        String title,
        Integer hskLevel,
        ContentStatus status,
        LocalDateTime updatedAt) {
}
