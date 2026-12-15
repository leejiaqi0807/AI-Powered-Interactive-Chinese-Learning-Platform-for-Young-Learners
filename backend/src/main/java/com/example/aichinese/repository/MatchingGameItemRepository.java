package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.MatchingGameItem;

public interface MatchingGameItemRepository extends JpaRepository<MatchingGameItem, Long> {

    default List<MatchingGameItem> findInDisplayOrder(Long gameId) {
        return findInDisplayOrder(List.of(gameId));
    }

    @Query("""
            select i from MatchingGameItem i where i.matchingGame.id in :gameIds
            order by i.sortOrder, i.id
            """)
    List<MatchingGameItem> findInDisplayOrder(@Param("gameIds") Collection<Long> gameIds);

    @Modifying
    @Query(value = """
            insert into matching_game_items (matching_game_id, left_text, right_text, pinyin, sort_order, created_at, updated_at)
            select :target, left_text, right_text, pinyin, sort_order, :now, :now
            from matching_game_items where matching_game_id = :source order by sort_order, id
            """, nativeQuery = true)
    void copyTo(@Param("source") Long source, @Param("target") Long target, @Param("now") LocalDateTime now);

    void deleteByMatchingGameId(Long gameId);
}
