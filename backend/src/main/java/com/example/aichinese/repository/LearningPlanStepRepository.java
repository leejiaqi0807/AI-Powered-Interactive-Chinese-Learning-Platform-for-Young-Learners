package com.example.aichinese.repository;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.example.aichinese.entity.LearningPlanStep;

public interface LearningPlanStepRepository extends JpaRepository<LearningPlanStep, Long> {

    List<LearningPlanStep> findByPlanIdOrderByPositionAsc(Long planId);

    /** Only a current catalogue class on this plan that the learner has not joined or finished can be picked. */
    @Query("select exists (select 1" + CoursePackageRepository.CATALOGUE_BASE + CoursePackageRepository.EXCLUDE_ENROLLED
            + CoursePackageRepository.LESSON_TO_DO + """
            and p.id = :classId and exists (
                select 1 from LearningPlanStep step
                where step.plan.id = :planId and step.stepKind = CLASS and step.refId = p.id
            ))
            """)
    boolean canPickClass(@Param("planId") Long planId, @Param("studentId") Long studentId, @Param("classId") Long classId);

    /**
     * Class badges on the catalogue belong to the same active plan as the learner's overview. A finished class gets none:
     * its step is done, so the plan does not ask the learner to join it again.
     */
    @Query("""
            select s.refId from LearningPlanStep s
            where s.stepKind = CLASS and s.plan.id = (
                select p.id from LearningPlan p where p.student.id = :studentId and p.active = true
                order by p.version desc limit 1)
              and exists (select 1
            """ + CoursePackageRepository.CATALOGUE_BASE + CoursePackageRepository.LESSON_TO_DO + """
                  and p.id = s.refId)
            order by s.position
            """)
    List<Long> findActiveClassIds(@Param("studentId") Long studentId);

    /** The steps of the student's drafts; run before {@link LearningPlanRepository#deleteDrafts}. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            delete from LearningPlanStep step
            where step.plan.id in (select p.id from LearningPlan p where p.student.id = :studentId and p.confirmed = false)
            """)
    void deleteDraftSteps(@Param("studentId") Long studentId);

    /** Account deletion: SparkBot's "Why" on each step, written from the same goal. */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update LearningPlanStep step set step.reason = null
            where step.plan.id in (select p.id from LearningPlan p where p.student.user.id = :userId)
            """)
    void clearStepReasons(@Param("userId") Long userId);
}
