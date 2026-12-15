package com.example.aichinese.service.plan;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.learn.LearnPathResponse;
import com.example.aichinese.dto.learn.StopState;
import com.example.aichinese.dto.learn.UnitState;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.service.learn.LearnPathService;

import lombok.RequiredArgsConstructor;

/**
 * What a plan can be built from: the published Learn units as this student sees them (done, active or locked, with the
 * minutes still to do) and the published classes, marking the ones the student joined. Nothing outside this catalogue
 * can become a plan step.
 */
@Component
@RequiredArgsConstructor
public class PlanCatalogue {

    private final LearnPathService learnPathService;
    private final CoursePackageRepository classes;

    /** A Learn unit; {@code text} is what goals are matched against (titles of the unit and its lessons). */
    public record Unit(
            Long id,
            int number,
            int level,
            String title,
            String titleZh,
            UnitState state,
            int remainingMinutes,
            List<LearnPathResponse.Stop> lessons,
            String text) {
    }

    /**
     * A published class; {@code joined} when the student is already in it ("In My classes"); {@code bestAfterUnit} is
     * the Learn unit it is best taken after (the class's own setting, null when it has none).
     */
    public record ClassOption(
            Long id,
            String title,
            String description,
            String topicName,
            Integer bestAfterUnit,
            boolean joined,
            String text) {
    }

    public record Catalogue(List<Unit> units, List<ClassOption> classes) {
    }

    @Transactional(readOnly = true)
    public Catalogue forNewPlan(StudentProfile student) {
        List<ClassOption> options = classes.findPlanClasses(student.getId()).stream()
                .map(card -> new ClassOption(card.id(), card.title(), card.description(),
                        card.topicName(), card.bestAfterUnit(), card.joined(),
                        Stream.of(card.title(), card.description(), card.topicName())
                                .filter(Objects::nonNull)
                                .collect(Collectors.joining(" · "))))
                .toList();
        List<Unit> units = new ArrayList<>();
        for (LearnPathResponse.Level level : learnPathService.path(student).levels()) {
            for (LearnPathResponse.Unit unit : level.units()) {
                if (unit.lessonCount() == 0) {
                    continue;
                }
                String text = Stream.concat(
                                Stream.of(unit.title(), unit.titleZh()),
                                unit.lessons().stream().map(LearnPathResponse.Stop::title))
                        .collect(Collectors.joining(" · "));
                units.add(new Unit(unit.id(), unit.number(), level.level(), unit.title(), unit.titleZh(), unit.state(),
                        remainingMinutes(unit), unit.lessons(), text));
            }
        }
        return new Catalogue(units, options);
    }

    /** The plan and Home both leave optional bonus chests out of study time. */
    static int remainingMinutes(LearnPathResponse.Unit unit) {
        return unit.lessons().stream()
                .filter(stop -> stop.state() != StopState.DONE && stop.kind() != LearnLessonKind.BONUS)
                .mapToInt(LearnPathResponse.Stop::minutes)
                .sum();
    }
}
