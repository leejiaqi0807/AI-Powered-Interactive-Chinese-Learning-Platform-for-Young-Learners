package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.LessonKeyPhrase;

public interface LessonKeyPhraseRepository extends JpaRepository<LessonKeyPhrase, Long> {

    List<LessonKeyPhrase> findByLessonIdInOrderBySortOrderAscIdAsc(Collection<Long> lessonIds);

    @Modifying
    @Query(value = """
            insert into lesson_key_phrases (lesson_id, chinese, pinyin, meaning, sort_order, created_at, updated_at)
            select :target, chinese, pinyin, meaning, sort_order, :now, :now
            from lesson_key_phrases where lesson_id = :source order by sort_order, id
            """, nativeQuery = true)
    void copyTo(@Param("source") Long source, @Param("target") Long target, @Param("now") LocalDateTime now);

    void deleteByLessonId(Long lessonId);
}
