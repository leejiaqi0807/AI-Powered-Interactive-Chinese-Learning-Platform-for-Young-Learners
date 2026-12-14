package com.example.aichinese.entity;

import java.time.LocalDateTime;

import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.entity.enums.AiFeatureSource;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.ForeignKey;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import lombok.Getter;
import lombok.Setter;

/**
 * The saved AI provider settings of one {@link AiFeature} (admin AI providers page). A feature without a row uses the
 * server configuration. {@code secretCiphertext} is the encrypted API key or Tencent SecretKey
 * ({@code AiCredentialCipher}); it never leaves the server and is never logged (Object's toString shows no field).
 */
@Getter
@Setter
@Entity
@Table(name = "ai_feature_configs", indexes = {
        @Index(name = "idx_ai_feature_configs_updated_by", columnList = "updated_by_user_id")
})
public class AiFeatureConfig {

    @Id
    @Enumerated(EnumType.STRING)
    @Column(name = "feature", nullable = false, updatable = false, length = 40)
    private AiFeature feature;

    @Enumerated(EnumType.STRING)
    @Column(name = "source", nullable = false, length = 10)
    private AiFeatureSource source;

    @Column(name = "provider", length = 40)
    private String provider;

    @Column(name = "api_base_url", length = 500)
    private String apiBaseUrl;

    @Column(name = "model_name", length = 120)
    private String modelName;

    @Column(name = "effort", length = 10)
    private String effort;

    /** The Tencent SecretId of the pronunciation check. */
    @Column(name = "access_id", length = 200)
    private String accessId;

    /** The Tencent SOE AppID of the pronunciation check. */
    @Column(name = "app_id", length = 20)
    private String appId;

    /** The public Tavus Embed deployment of the live video call. */
    @Column(name = "deployment_id", length = 100)
    private String deploymentId;

    @Column(name = "secret_ciphertext", length = 1024)
    private String secretCiphertext;

    @Column(name = "secret_hint", length = 8)
    private String secretHint;

    /** Null until the row is first saved; the admin page's revision is {@code version + 1} (0 for no row). */
    @Version
    @Column(name = "version", nullable = false)
    private Long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "updated_by_user_id",
            foreignKey = @ForeignKey(name = "fk_ai_feature_configs_updated_by"))
    @OnDelete(action = OnDeleteAction.SET_NULL)
    private User updatedByUser;

    @PrePersist
    void onCreate() {
        LocalDateTime now = LocalDateTime.now();
        createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = LocalDateTime.now();
    }
}
