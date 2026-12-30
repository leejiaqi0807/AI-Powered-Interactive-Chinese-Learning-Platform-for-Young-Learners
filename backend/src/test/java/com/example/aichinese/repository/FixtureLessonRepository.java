package com.example.aichinese.repository;

import com.example.aichinese.entity.Lesson;
import java.util.Optional;
import org.springframework.context.annotation.Primary;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

@Primary
public interface FixtureLessonRepository extends LessonRepository {
    /** Demo histories refer to the original lesson in a named class. Lesson titles can repeat across classes. */
    @Query("""
            select lesson from Lesson lesson
            where lesson.module.coursePackage.title = :classTitle and lesson.title = :lessonTitle and lesson.revisionOf is null
            order by lesson.id limit 1
            """)
    Optional<Lesson> findByClassAndLessonTitle(@Param("classTitle") String classTitle, @Param("lessonTitle") String lessonTitle);
}
