package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.dto.support.LearnerSupport;
import com.example.aichinese.entity.SupportMessage;
import com.example.aichinese.entity.UploadedFile;

public interface SupportMessageRepository extends JpaRepository<SupportMessage, Long> {

    // Appends hold the request lock. ID order agrees with latestMessageId even across server clock changes.
    @EntityGraph(attributePaths = { "author", "attachment" })
    List<SupportMessage> findByRequestIdOrderByIdAsc(Long requestId);

    @Query("""
            select new com.example.aichinese.dto.support.LearnerSupport$Message(
                m.id, m.fromSupport, m.body, m.createdAt, (m.fromSupport = false and m.attachment is not null))
            from SupportMessage m
            where m.request.id = :requestId
              and (m.fromSupport = false or m.deliveryStatus in (ACCEPTED, IN_APP))
            order by m.id
            """)
    List<LearnerSupport.Message> findLearnerMessages(@Param("requestId") Long requestId);

    @Query("select max(m.id) from SupportMessage m where m.request.id = :requestId")
    Long latestMessageId(@Param("requestId") Long requestId);

    boolean existsByRequestIdAndFromSupportFalseAndCreatedAtAfter(Long requestId, LocalDateTime time);

    /** The last message the learner can read. A reply whose email is not confirmed is not in their thread. */
    @Query("""
            select max(m.id) from SupportMessage m
            where m.request.id = :requestId
              and (m.fromSupport = false or m.deliveryStatus in (ACCEPTED, IN_APP))
            """)
    Long latestLearnerMessageId(@Param("requestId") Long requestId);

    @Query("select attachment from SupportMessage m join m.attachment attachment where m.id = :messageId")
    Optional<UploadedFile> findAttachmentByMessageId(@Param("messageId") Long messageId);

    @Query("""
            select file from SupportMessage m join m.attachment file
            where m.id = :messageId and m.request.number = :number and m.request.requester.id = :owner
              and m.fromSupport = false
            """)
    Optional<UploadedFile> findLearnerScreenshot(@Param("owner") Long owner, @Param("number") int number,
            @Param("messageId") long messageId);

    @Query("select attachment from SupportMessage m join m.attachment attachment where m.request.id in :requestIds")
    List<UploadedFile> findAttachmentsByRequestIdIn(@Param("requestIds") Collection<Long> requestIds);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from SupportMessage m where m.request.id in :requestIds")
    int deleteByRequestIdIn(@Param("requestIds") Collection<Long> requestIds);
}
