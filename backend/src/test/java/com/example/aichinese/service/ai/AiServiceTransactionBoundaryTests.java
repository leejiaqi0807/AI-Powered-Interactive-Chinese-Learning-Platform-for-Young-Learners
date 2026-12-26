package com.example.aichinese.service.ai;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;

import com.example.aichinese.service.plan.LearningPlanService;
import com.example.aichinese.service.plan.PlanAdvisor;

/** A remote AI call (up to the provider timeout) must never hold a database connection and row locks open. */
class AiServiceTransactionBoundaryTests {

    /** Every service method that waits for a provider's answer, and the preparation of a chat turn. */
    private static final Map<Class<?>, List<String>> AI_REQUESTS = Map.of(
            AiGateway.class, List.of("execute", "assessPronunciation"),
            AiProviderSettingsService.class, List.of("test"),
            AiService.class, List.of("prepareChat", "completeChat", "quizGenerator", "quizDraft", "storyGenerator"),
            XiaomeiService.class, List.of("reply", "summary"),
            AiPracticeCheckService.class, List.of("check"),
            LearningPlanService.class, List.of("build", "updateGoal", "retake"),
            PlanAdvisor.class, List.of("draft"));

    @Test
    void aiRequestsDoNotWrapRemoteCallsInDatabaseTransactions() {
        // Resolve method, class and inherited annotations the same way as Spring's transaction interceptor.
        var transactions = new AnnotationTransactionAttributeSource();
        AI_REQUESTS.forEach((service, names) -> names.forEach(name ->
                assertThat(service.getMethods()).filteredOn(method -> method.getName().equals(name))
                        .as("transaction around %s.%s", service.getSimpleName(), name).isNotEmpty()
                        .allSatisfy(method -> assertThat(transactions.getTransactionAttribute(method, service)).isNull())));
    }
}
