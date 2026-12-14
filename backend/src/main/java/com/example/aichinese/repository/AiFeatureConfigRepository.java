package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.AiFeatureConfig;
import com.example.aichinese.entity.enums.AiFeature;

import jakarta.persistence.LockModeType;

public interface AiFeatureConfigRepository extends JpaRepository<AiFeatureConfig, AiFeature> {

    /** Every saved row with the admin who saved it last (the admin AI providers page). */
    @EntityGraph(attributePaths = "updatedByUser")
    @Query("select c from AiFeatureConfig c")
    List<AiFeatureConfig> findAllWithEditor();

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select c from AiFeatureConfig c where c.feature = :feature")
    Optional<AiFeatureConfig> findLocked(@Param("feature") AiFeature feature);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select c from AiFeatureConfig c where c.feature in :features")
    List<AiFeatureConfig> findLockedIn(@Param("features") Collection<AiFeature> features);
}
