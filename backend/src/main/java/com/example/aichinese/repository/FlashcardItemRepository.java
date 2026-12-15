package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.FlashcardItem;

public interface FlashcardItemRepository extends JpaRepository<FlashcardItem, Long> {

    List<FlashcardItem> findByFlashcardIdOrderBySortOrderAscIdAsc(Long flashcardId);

    List<FlashcardItem> findByFlashcardIdInOrderBySortOrderAscIdAsc(Collection<Long> flashcardIds);

    @Modifying
    @Query(value = """
            insert into flashcard_items (flashcard_id, hanzi, pinyin, meaning, example, example_meaning, sort_order, created_at, updated_at)
            select :target, hanzi, pinyin, meaning, example, example_meaning, sort_order, :now, :now
            from flashcard_items where flashcard_id = :source order by sort_order, id
            """, nativeQuery = true)
    void copyTo(@Param("source") Long source, @Param("target") Long target, @Param("now") LocalDateTime now);

    void deleteByFlashcardId(Long flashcardId);
}
