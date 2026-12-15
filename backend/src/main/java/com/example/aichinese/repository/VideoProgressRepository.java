package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.VideoProgress;

public interface VideoProgressRepository extends JpaRepository<VideoProgress, Long> {

    Optional<VideoProgress> findByStudentIdAndRecordedVideoId(Long studentId, Long recordedVideoId);

    /** completed is null until the learner starts the video. */
    record LessonVideo(RecordedLessonVideo video, Boolean completed) {
    }

    @Query("""
            select v, p.completed from RecordedLessonVideo v
            left join VideoProgress p on p.recordedVideo = v and p.student.id = :studentId
            where v.lesson.id in :lessonIds and v.active = true
            order by v.sortOrder, v.id
            """)
    List<LessonVideo> findLessonVideos(@Param("studentId") Long studentId, @Param("lessonIds") Collection<Long> lessonIds);

    boolean existsByRecordedVideoId(Long recordedVideoId);
}
