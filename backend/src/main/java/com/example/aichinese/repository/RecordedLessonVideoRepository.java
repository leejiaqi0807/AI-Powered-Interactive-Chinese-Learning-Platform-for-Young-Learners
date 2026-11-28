package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.RecordedLessonVideo;

import jakarta.persistence.LockModeType;

public interface RecordedLessonVideoRepository extends JpaRepository<RecordedLessonVideo, Long> {

    Optional<RecordedLessonVideo> findFirstByLessonIdAndActiveTrueOrderBySortOrderAscIdAsc(Long lessonId);

    List<RecordedLessonVideo> findByLessonIdInAndActiveTrueOrderBySortOrderAscIdAsc(Collection<Long> lessonIds);

    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select v from RecordedLessonVideo v where v.lesson.id = :lessonId and v.active = true order by v.sortOrder asc, v.id asc")
    List<RecordedLessonVideo> findActiveForShareByLessonId(@Param("lessonId") Long lessonId);

    @EntityGraph(attributePaths = "uploadedFile")
    List<RecordedLessonVideo> findByLessonId(Long lessonId);
}
