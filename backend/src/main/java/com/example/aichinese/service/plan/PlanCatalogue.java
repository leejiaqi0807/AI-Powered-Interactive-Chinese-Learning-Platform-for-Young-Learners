package com.example.aichinese.service.plan;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.CoursePackageRepository.PlanClass;
import com.example.aichinese.repository.LearnLessonRepository;
import com.example.aichinese.repository.LearnLessonRepository.PlanLesson;

import lombok.RequiredArgsConstructor;

/** Published lessons, outstanding study time and available classes for a new plan. */
@Component
@RequiredArgsConstructor
public class PlanCatalogue {

    private final LearnLessonRepository lessons;
    private final CoursePackageRepository classes;

    public record Unit(Long id, int number, int level, String title, String titleZh,
            boolean done, int remainingMinutes, String lessonTitles) {

        String text() {
            return title + " · " + titleZh + " · " + lessonTitles;
        }
    }

    public record Catalogue(List<Unit> units, List<PlanClass> classes) {
    }

    @Transactional(readOnly = true)
    public Catalogue forNewPlan(StudentProfile student) {
        Long studentId = student.getId();
        return new Catalogue(List.copyOf(publishedUnits(studentId).values()), classes.findPlanClasses(studentId));
    }

    /** Keyed by unit id in path order. A draft keeps its own list even when the catalogue grows. */
    Map<Long, Unit> publishedUnits(Long studentId) {
        return lessons.findPlanLessons(studentId, LearnLessonKind.COUNTED_AS_LESSONS).stream()
                .collect(Collectors.groupingBy(PlanLesson::unitId, LinkedHashMap::new,
                        Collectors.collectingAndThen(Collectors.toList(), PlanCatalogue::unit)));
    }

    private static Unit unit(List<PlanLesson> rows) {
        var first = rows.getFirst();
        var remaining = rows.stream().filter(row -> row.completionId() == null).toList();
        return new Unit(first.unitId(), first.number(), first.level(), first.unitTitle(), first.unitTitleZh(),
                remaining.isEmpty(), remaining.stream().mapToInt(PlanLesson::minutes).sum(),
                rows.stream().map(PlanLesson::title).collect(Collectors.joining(", ")));
    }
}
