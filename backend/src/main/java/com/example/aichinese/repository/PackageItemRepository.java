package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.PackageItem;

public interface PackageItemRepository extends JpaRepository<PackageItem, Long> {

    /** Derived delete removes managed PackageItem rows from the L1 cache before the parent class is deleted. */
    void deleteByCoursePackage(CoursePackage coursePackage);

    record ClassUnit(Long classId, LearningModule unit) {
    }

    @Query("""
            select new com.example.aichinese.repository.PackageItemRepository$ClassUnit(item.coursePackage.id, unit)
            from PackageItem item join item.module unit
            where item.coursePackage.id in :classIds
            order by item.sortOrder, item.id
            """)
    List<ClassUnit> findUnitsInOrder(@Param("classIds") Collection<Long> classIds);

    record UnitPositions(long count, int next) {
    }

    @Query("select count(item), coalesce(max(item.sortOrder), 0) + 1 from PackageItem item where item.coursePackage.id = :classId")
    UnitPositions unitPositions(@Param("classId") Long classId);

    /** A unit belongs to exactly one class (uk_package_items_item). */
    @Query("select item.coursePackage from PackageItem item where item.module.id = :unitId")
    Optional<CoursePackage> findClassOfUnit(@Param("unitId") Long unitId);

    @Query("select item.coursePackage.id from PackageItem item where item.module.id = :unitId")
    Optional<Long> findClassIdOfUnit(@Param("unitId") Long unitId);
}
