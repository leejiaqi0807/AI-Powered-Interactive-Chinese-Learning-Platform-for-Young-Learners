package com.example.aichinese.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.dto.ai.AiReportSnapshot;
import com.example.aichinese.entity.AiChatMessage;

public interface AiChatMessageRepository extends JpaRepository<AiChatMessage, Long> {

    /** Appends hold the session lock. ID order keeps pairs together and agrees with findReportTurn across clock changes. */
    List<AiChatMessage> findBySessionIdOrderByIdDesc(Long sessionId, Pageable pageable);

    /** An owned assistant answer and the closest earlier user question in that same session, if any. */
    @Query("""
            select (select q.messageText from AiChatMessage q
                    where q.session = a.session and q.senderRole = USER and q.id < a.id
                    order by q.id desc limit 1), a.messageText
            from AiChatMessage a
            where a.id = :answerId and a.senderRole = ASSISTANT and a.session.user.id = :studentId
            """)
    Optional<AiReportSnapshot> findReportTurn(@Param("studentId") Long studentId, @Param("answerId") Long answerId);

    /** Removes every chat turn owned by a deleted account so free-form learner prompts are not retained. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from AiChatMessage m where m.session.id in (select s.id from AiChatSession s where s.user.id = :userId)")
    int deleteBySessionUserId(@Param("userId") Long userId);
}
