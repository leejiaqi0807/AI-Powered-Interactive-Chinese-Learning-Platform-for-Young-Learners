package com.example.aichinese.entity.base;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;

import org.hibernate.proxy.HibernateProxy;

import jakarta.persistence.Column;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.MappedSuperclass;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
@MappedSuperclass
public abstract class BaseEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @Column(name = "updated_at", nullable = false)
    private LocalDateTime updatedAt;

    /** Keeps a creation or change time set before the first save; the ones not set become now. */
    @PrePersist
    protected void onCreate() {
        final LocalDateTime now = databaseTime();
        if (createdAt == null) {
            createdAt = now;
        }
        if (updatedAt == null) {
            updatedAt = now;
        }
    }

    /**
     * Advance the version even if two writes share a clock tick or the clock moves back. Call this explicitly
     * for child-only edits so Hibernate also flushes the parent. Bulk JPQL updates skip this callback.
     */
    @PreUpdate
    public void touch() {
        LocalDateTime now = databaseTime();
        updatedAt = updatedAt == null || now.isAfter(updatedAt)
                ? now : updatedAt.truncatedTo(ChronoUnit.MICROS).plus(1, ChronoUnit.MICROS);
    }

    /** Match MySQL DATETIME(6) so a timestamp returned on save also matches the next read. */
    private static LocalDateTime databaseTime() {
        return LocalDateTime.now().truncatedTo(ChronoUnit.MICROS);
    }

    /**
     * Whether nobody has saved the row since the caller read it. {@code expected} is the update time the API returned
     * then, with an offset, while the row holds a server-local time. A caller that sends none asks for no check.
     */
    public boolean isUnchangedSince(Instant expected) {
        return expected == null
                || (updatedAt != null && updatedAt.atZone(ZoneId.systemDefault()).toInstant().equals(expected));
    }

    @Override
    public final boolean equals(Object other) {
        if (this == other) {
            return true;
        }
        if (!(other instanceof BaseEntity that) || entityType() != that.entityType()) {
            return false;
        }
        Long thisId = entityId();
        return thisId != null && thisId.equals(that.entityId());
    }

    @Override
    public final int hashCode() {
        return entityType().hashCode();
    }

    @Override
    public final String toString() {
        return entityType().getSimpleName() + "(id=" + entityId() + ")";
    }

    // All concrete entities have their own table. The proxy already knows its type and key, even after detachment.
    private Class<?> entityType() {
        return this instanceof HibernateProxy proxy ? proxy.getHibernateLazyInitializer().getPersistentClass() : getClass();
    }

    protected final Long entityId() {
        return this instanceof HibernateProxy proxy ? (Long) proxy.getHibernateLazyInitializer().getInternalIdentifier() : id;
    }
}
