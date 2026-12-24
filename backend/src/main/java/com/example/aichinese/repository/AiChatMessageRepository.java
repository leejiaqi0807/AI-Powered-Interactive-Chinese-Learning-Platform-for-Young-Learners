package com.example.aichinese.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.dto.ai.AiChatTurn;
import com.example.aichinese.dto.ai.AiReportSnapshot;
import com.example.aichinese.entity.AiChatMessage;

public interface AiChatMessageRepository extends JpaRepository<AiChatMessage, Long> {

    /** Appends hold the session lock. ID order keeps pairs together and agrees with findReportTurn across clock changes. */
    List<AiChatMessage> findBySessionIdOrderByIdDesc(Long sessionId, Pageable pageable);

    /** Review and reporting always pair an answer with the same question, even if the clock moved back. */
    String QUESTION = "(select q.messageText from AiChatMessage q where q.session = a.session"
            + " and q.senderRole = USER and q.id < a.id order by q.id desc limit 1)";
    String OWN_ANSWERS = " from AiChatMessage a where a.senderRole = ASSISTANT and a.session.user.id = :studentId";
    /** Whether the learner has reported the answer. */
    String REPORTED = "exists (select 1 from AiResponseReport r where r.studentUser.id = :studentId"
            + " and r.featureKey = CHAT_TUTOR and r.itemRef = cast(a.id as string))";

    @Query("select " + QUESTION + ", a.messageText" + OWN_ANSWERS + " and a.id = :answerId")
    Optional<AiReportSnapshot> findReportTurn(@Param("studentId") Long studentId, @Param("answerId") Long answerId);

    @Query(value = "select a.id, a.createdAt, " + QUESTION + ", a.messageText, " + REPORTED + OWN_ANSWERS
            + " order by a.id desc",
            countQuery = "select count(a)" + OWN_ANSWERS)
    Page<AiChatTurn> findHistory(@Param("studentId") Long studentId, Pageable page);

    @Query("select max(a.id)" + OWN_ANSWERS)
    Optional<Long> latestAnswerId(@Param("studentId") Long studentId);

    /** Removes only this learner's chat turns when clearing history or deleting the account. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from AiChatMessage m where m.session.id in (select s.id from AiChatSession s where s.user.id = :userId)")
    int deleteBySessionUserId(@Param("userId") Long userId);
}
