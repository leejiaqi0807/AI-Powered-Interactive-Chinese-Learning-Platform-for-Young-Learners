package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.lang.NonNull;

import com.example.aichinese.dto.admin.AdminDashboardResponse;
import com.example.aichinese.entity.AiResponseReport;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiResponseReportStatus;

import jakarta.persistence.LockModeType;

public interface AiResponseReportRepository extends JpaRepository<AiResponseReport, Long> {

    @Override
    @EntityGraph(attributePaths = { "studentUser", "reviewerUser" })
    @NonNull
    Optional<AiResponseReport> findById(@NonNull Long id);

    @Query("""
            select new com.example.aichinese.dto.admin.AdminDashboardResponse$AiReportItem(
                    report.id, report.reasonCategory, report.studentUser.displayName, report.createdAt)
            from AiResponseReport report where report.status = PENDING_REVIEW
            order by report.createdAt desc, report.id desc
            """)
    Page<AdminDashboardResponse.AiReportItem> findDashboardItems(Pageable pageable);

    Optional<AiResponseReport> findByIdAndStudentUserId(Long id, Long studentUserId);

    /** The learner's latest report of one item, locked: writing to it beside an admin's decision would undo the decision. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<AiResponseReport> findFirstLockedByStudentUserIdAndFeatureKeyAndItemRefOrderByIdDesc(
            Long studentUserId, AiFeatureKey featureKey, String itemRef);

    boolean existsByStudentUserIdAndFeatureKeyAndItemRef(Long studentUserId, AiFeatureKey featureKey, String itemRef);

    /** Which of these items the learner has reported. */
    @Query("""
            select report.itemRef from AiResponseReport report
            where report.studentUser.id = :studentUserId and report.featureKey = :featureKey and report.itemRef in :itemRefs
            """)
    Set<String> findReportedItemRefs(
            @Param("studentUserId") Long studentUserId,
            @Param("featureKey") AiFeatureKey featureKey,
            @Param("itemRefs") Collection<String> itemRefs);

    Page<AiResponseReport> findByStudentUserIdOrderByCreatedAtDescIdDesc(Long studentUserId, Pageable pageable);

    /** Every report, open ones first, newest first within each group. */
    @EntityGraph(attributePaths = { "studentUser", "reviewerUser" })
    @Query("""
            select report from AiResponseReport report
            order by case when report.status = PENDING_REVIEW then 0 else 1 end, report.createdAt desc, report.id desc
            """)
    Page<AiResponseReport> findAllOpenFirst(Pageable pageable);

    @Query("select report.id from AiResponseReport report where report.studentUser.id = :studentUserId")
    List<Long> findIdsByStudentUserId(@Param("studentUserId") Long studentUserId);

    /**
     * The report, locked alone: a join would also lock the joined rows, the learner's and the last reviewer's accounts,
     * and hold up their own account writes (a token refresh, an AI request) until the review ends.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<AiResponseReport> findLockedById(Long id);

    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select report.status from AiResponseReport report where report.id = :id")
    Optional<AiResponseReportStatus> findStatusWithReadLock(@Param("id") Long id);

    /** Account deletion: plan reports carry the learner's own goal words and SparkBot's personal plan copy. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from AiResponseReport report where report.studentUser.id = :studentUserId and report.featureKey = :featureKey")
    void deleteByStudentUserIdAndFeatureKey(
            @Param("studentUserId") Long studentUserId,
            @Param("featureKey") AiFeatureKey featureKey);

    /**
     * Keep the answer and review decision while removing learner inputs and direct mentions of the deleted account. The
     * reference goes too: a fingerprint could still be matched against the removed words.
     */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = """
            update ai_response_reports
            set description = null, prompt_snapshot = null, item_ref = null,
                ai_response_snapshot = regexp_replace(ai_response_snapshot, :identifiers, '…', 1, 0, 'i'),
                reviewer_note = regexp_replace(reviewer_note, :identifiers, '…', 1, 0, 'i')
            where student_user_id = :studentUserId
            """, nativeQuery = true)
    void clearPersonalTextByStudentUserId(@Param("studentUserId") Long studentUserId,
            @Param("identifiers") String identifiers);
}
