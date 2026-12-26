package com.example.aichinese.repository;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import jakarta.persistence.LockModeType;

import com.example.aichinese.entity.LearningMistake;
import com.example.aichinese.entity.enums.MistakeSource;

public interface LearningMistakeRepository extends JpaRepository<LearningMistake, Long> {

    /** Takes items off every learner's Revision list whose recorded question or answer is no longer right. */
    @Modifying(flushAutomatically = true)
    @Query("update LearningMistake m set m.clearedAt = :now, m.updatedAt = :now"
            + " where m.itemRef in :itemRefs and m.clearedAt is null")
    int clearWaiting(@Param("itemRefs") Collection<String> itemRefs, @Param("now") LocalDateTime now);

    /** Asks a waiting item on every learner's Revision list as its set has it now. What the learners did stays. */
    @Modifying(flushAutomatically = true)
    @Query("""
            update LearningMistake m set m.prompt = :prompt, m.hanzi = :hanzi, m.pinyin = :pinyin, m.meaning = :meaning,
                m.audioText = :audioText, m.choices = :choices, m.answer = :answer, m.explanation = :explanation,
                m.updatedAt = :now
            where m.itemRef = :itemRef and m.clearedAt is null
            """)
    void refreshWaiting(
            @Param("itemRef") String itemRef,
            @Param("prompt") String prompt,
            @Param("hanzi") String hanzi,
            @Param("pinyin") String pinyin,
            @Param("meaning") String meaning,
            @Param("audioText") String audioText,
            @Param("choices") String choices,
            @Param("answer") String answer,
            @Param("explanation") String explanation,
            @Param("now") LocalDateTime now);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select m from LearningMistake m where m.student.id = :studentId and m.itemRef = :itemRef")
    Optional<LearningMistake> findLockedByStudentIdAndItemRef(
            @Param("studentId") Long studentId,
            @Param("itemRef") String itemRef);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select m from LearningMistake m where m.student.id = :studentId and m.itemRef in :itemRefs order by m.id asc")
    List<LearningMistake> findLockedByStudentIdAndItemRefIn(
            @Param("studentId") Long studentId,
            @Param("itemRefs") Collection<String> itemRefs);

    /** The list and the rotating review queue use different sort orders. */
    @Query("""
            select m from LearningMistake m
            where m.student.id = :studentId
              and m.clearedAt is null
              and (:source is null or m.mistakeSource = :source)
            """)
    List<LearningMistake> findWaiting(
            @Param("studentId") Long studentId,
            @Param("source") MistakeSource source,
            Pageable pageable);

    long countByStudentIdAndClearedAtIsNull(Long studentId);

    long countByStudentUserIdAndClearedAtIsNull(Long userId);

    record WaitingCounts(long learn, long practice) {
        public long all() {
            return learn + practice;
        }

        public long forSource(MistakeSource source) {
            return switch (source) {
                case LEARN -> learn;
                case PRACTICE -> practice;
                case null -> all();
            };
        }
    }

    @Query("""
            select count(m.id) filter (where m.mistakeSource = LEARN),
                   count(m.id) filter (where m.mistakeSource = PRACTICE)
            from LearningMistake m
            where m.student.id = :studentId and m.clearedAt is null
            """)
    WaitingCounts countWaitingBySource(@Param("studentId") Long studentId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select m from LearningMistake m where m.student.id = :studentId and m.id in :ids and m.clearedAt is null order by m.id asc")
    List<LearningMistake> findLockedWaitingByStudentIdAndIdIn(
            @Param("studentId") Long studentId,
            @Param("ids") Collection<Long> ids);

    Optional<LearningMistake> findByIdAndStudentIdAndClearedAtIsNull(Long id, Long studentId);

    /** A learner's user id and how many of their mistakes wait. */
    record Waiting(Long userId, long waiting) {
    }

    /** Bounded keyset slice of active learners with at least {@code minimum} mistakes waiting. */
    @Query("""
            select m.student.user.id from LearningMistake m
            where m.clearedAt is null and m.student.user.id > :afterUserId
              and m.student.user.active = true and m.student.user.deletedAt is null
            group by m.student.user.id
            having count(m) >= :minimum
            order by m.student.user.id asc
            """)
    List<Long> findLearnersWithWaitingMistakes(
            @Param("minimum") long minimum,
            @Param("afterUserId") Long afterUserId,
            Pageable pageable);

    /** Lock the counted rows against answer corrections. Hibernate's follow-on lock misses aggregate projections. */
    @Query(value = """
            select s.user_id, count(*)
            from student_profiles s join learning_mistakes m on m.student_id = s.id
            where s.user_id in :userIds and m.cleared_at is null
            group by s.user_id
            having count(*) >= :minimum
            for share of m
            """, nativeQuery = true)
    List<Waiting> countForReminder(@Param("userIds") Collection<Long> userIds, @Param("minimum") long minimum);
}
