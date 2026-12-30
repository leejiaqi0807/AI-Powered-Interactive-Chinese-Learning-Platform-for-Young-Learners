package com.example.aichinese.support;

import java.util.List;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.service.OutboundCostGuard;
import com.example.aichinese.service.learn.PracticeSetDirectory;
import org.springframework.test.util.ReflectionTestUtils;
import jakarta.persistence.EntityManager;

public final class FixtureSupport {
    private FixtureSupport() {}

    public static OutboundCostGuard noBilling() {
        return new OutboundCostGuard(org.mockito.Mockito.mock(javax.sql.DataSource.class), false, "");
    }

    public static List<PracticeActivityContent> sets(PracticeSetDirectory directory, PracticeType type, ContentStatus status) {
        var em = (EntityManager) ReflectionTestUtils.getField(directory, "entityManager");
        String entity = switch(type) {
            case FLASHCARDS -> "Flashcard";
            case TYPING -> "TypingExercise";
            case LISTENING -> "ListeningExercise";
            case TRACING -> "TracingExercise";
            case DRAG_DROP -> "DragDropActivity";
            case MATCHING -> "MatchingGame";
        };
        String scope = switch(type) {
            case FLASHCARDS, TRACING, MATCHING -> " and a.lesson is null";
            default -> "";
        };
        return em.createQuery("from " + entity + " a where 1=1" + scope
                + (status == null ? "" : " and a.contentStatus = " + status.name()) + " order by a.id",
                PracticeActivityContent.class).getResultList();
    }
}
