package com.example.aichinese.entity;

import java.time.LocalDateTime;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.Getter;

/** Only the highest counted step of an active run is kept. The signed token carries its answers. */
@Getter
@Entity
@Table(name = "level_check_run_counts", indexes = @Index(name = "idx_level_check_run_counts_last_seen", columnList = "last_seen_at"))
public class LevelCheckRunCount {

    @Id
    @Column(name = "run_id", columnDefinition = "char(36)")
    private String runId;

    @Column(name = "counted_through", nullable = false)
    private int countedThrough;

    @Column(name = "last_seen_at", nullable = false)
    private LocalDateTime lastSeenAt;
}
