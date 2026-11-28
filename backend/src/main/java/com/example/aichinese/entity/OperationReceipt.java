package com.example.aichinese.entity;

import java.time.LocalDateTime;

import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;
import org.hibernate.type.SqlTypes;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

@Entity
@Getter
@Table(name = "operation_receipts")
public class OperationReceipt {
    @Id
    @Column(name = "operation_id", columnDefinition = "char(36)")
    private String id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "actor_user_id")
    @OnDelete(action = OnDeleteAction.CASCADE)
    private User actor;

    @Column(name = "request_hash", nullable = false, columnDefinition = "char(64)")
    private String requestHash;

    @Setter
    @Column(name = "started_at")
    private LocalDateTime startedAt;

    @Setter
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "result_json", columnDefinition = "json")
    private String result;

    @Setter
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "support_request_id")
    @OnDelete(action = OnDeleteAction.CASCADE)
    private SupportRequest supportRequest;
}
