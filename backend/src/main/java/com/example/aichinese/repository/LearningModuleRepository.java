package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.LearningModule;

public interface LearningModuleRepository extends JpaRepository<LearningModule, Long> {

    @Query("""
            select unit from LearningModule unit
            where unit.coursePackage.id in :classIds
            order by unit.coursePackage.id, unit.sortOrder
            """)
    List<LearningModule> findUnitsInOrder(@Param("classIds") Collection<Long> classIds);

    record UnitPositions(long count, int next) {
    }

    @Query("""
            select count(unit), coalesce(max(unit.sortOrder), 0) + 1
            from LearningModule unit where unit.coursePackage.id = :classId
            """)
    UnitPositions unitPositions(@Param("classId") Long classId);

    @Query("select unit.coursePackage.id from LearningModule unit where unit.id = :unitId")
    Optional<Long> findClassIdOfUnit(@Param("unitId") Long unitId);
}
