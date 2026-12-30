package com.example.aichinese.service.plan;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Optional;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import com.example.aichinese.entity.LearningPlan;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.learn.LearnClock;
import lombok.RequiredArgsConstructor;

@org.springframework.stereotype.Component
@RequiredArgsConstructor
public class PlanFixture {
    private final LearningPlanService service;
    private final PlanCatalogue planCatalogue;
    private final StudentLearningAccessService accessService;
    private final LearnClock clock;

    /**
     * A plan built earlier from a known SparkBot draft, for the demo data: composed by the same rules as of
     * {@code builtAt} and saved as started then.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void seed(
            StudentProfile student,
            PlanComposer.Goal goal,
            PlanComposer.Placement placement,
            Optional<PlanComposer.AiDraft> draft,
            LocalDateTime builtAt) {
        // builtAt is server-local; a plan's days are platform days, like everywhere else in the plan.
        LocalDate startsOn = clock.dayOf(builtAt);
        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, placement, planCatalogue.forNewPlan(student));
        PlanComposer.Composed composed = PlanComposer.compose(goal, placement, candidates, draft, startsOn);
        LearningPlan plan = org.springframework.test.util.ReflectionTestUtils.invokeMethod(service, "newVersion", accessService.lockProfile(student), false, goal, startsOn, builtAt);
        org.springframework.test.util.ReflectionTestUtils.invokeMethod(service, "save", plan, placement, placement.checked() ? builtAt : null, composed, draft, null);
    }
}
