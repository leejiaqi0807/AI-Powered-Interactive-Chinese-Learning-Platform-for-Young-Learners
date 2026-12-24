package com.example.aichinese.service.plan;

import java.util.Comparator;
import java.util.List;
import java.util.Optional;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.learn.LearnPathResponse;
import com.example.aichinese.dto.learn.StopState;
import com.example.aichinese.dto.learn.TodayResponse;
import com.example.aichinese.dto.learn.UnitState;
import com.example.aichinese.dto.plan.HomeResponse;
import com.example.aichinese.dto.plan.PlanResponses;
import com.example.aichinese.entity.LearningPlan;
import com.example.aichinese.entity.LearningPlanStep;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.repository.ClassEnrolmentRepository;
import com.example.aichinese.repository.LearnQuestionRepository;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.repository.LessonProgressRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.account.EmailConfirmationService;
import com.example.aichinese.service.ai.AiHelperStatusService;
import com.example.aichinese.service.learn.XpService;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * The student Home in one request. The next lesson is the next open stop of the Learn path (a level checkpoint once
 * every lesson of its level is done), which the plan always follows (its Learn steps are path units in order), and it
 * says whether it is in the plan (the path goes on past the plan's last unit); its key phrase is a sentence from the
 * lesson itself.
 */
@Service
@RequiredArgsConstructor
public class StudentHomeService {

    private final StudentLearningAccessService accessService;
    private final LearningPlanRepository planRepository;
    private final ClassEnrolmentRepository enrolments;
    private final LessonProgressRepository classProgress;
    private final PlanViewAssembler assembler;
    private final XpService xpService;
    private final AiHelperStatusService aiStatus;
    private final LearnQuestionRepository questionRepository;
    private final EmailConfirmationService emailConfirmationService;

    @Transactional(readOnly = true)
    public HomeResponse home(SecurityUserDetails currentUser) {
        StudentProfile student = accessService.requireStudent(currentUser);
        User user = student.getUser();
        Optional<LearningPlan> plan = planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(student.getId());
        PlanViewAssembler.Live live = assembler.live(student, plan.orElse(null));
        PlanResponses.Summary summary = plan.map(found -> assembler.summary(student, found, live)).orElse(null);
        TodayResponse today = xpService.dailyProgress(student, live.goalWeek());
        // The plan's own class first, as "This week" on its page names it.
        HomeResponse.ClassLesson nextClass = PlanViewAssembler.nextClass(live)
                .map(card -> new HomeResponse.ClassLesson(card.summary().id(), card.summary().title(),
                        card.nextStep().lessonId(), card.nextStep().lessonTitle()))
                .or(() -> enrolments.nextClassLesson(student.getId())).orElse(null);
        boolean firstTime = student.getTotalPoints() == 0 && live.path().completedLessons() == 0
                && today.mistakesWaiting() == 0 && nextClass == null && enrolments.countVisibleClasses(student.getId()) == 0
                // Work in a class gives no XP and stays after the learner has left it.
                && !classProgress.existsByStudentId(student.getId());
        return new HomeResponse(
                firstName(user.getDisplayName()),
                today,
                firstTime,
                live.path().levels().stream().filter(level -> !level.optionalReview())
                        .flatMap(level -> level.units().stream()).anyMatch(unit -> unit.lessonCount() > 0),
                aiStatus.canStartConversation(user.getId()),
                emailConfirmationService.status(user),
                student.getPlanSetupState(),
                next(live),
                nextClass,
                summary);
    }

    private HomeResponse.NextLesson next(PlanViewAssembler.Live live) {
        LearnPathResponse.NextLesson next = live.path().nextLesson();
        if (next == null) {
            return checkpoint(live);
        }
        Optional<LearningPlanStep> planned = live.planSteps().stream()
                .filter(step -> step.getStepKind() == PlanStepKind.LEARN_UNIT && step.getRefId().equals(next.unitId()))
                .findFirst();
        // The next lesson comes from the same path as the catalogue, so its unit is always there.
        LearnPathResponse.Unit unit = live.units().get(next.unitId());
        int level = live.path().levels().stream().filter(group -> group.units().contains(unit))
                .findFirst().orElseThrow().level();
        // The unit's lessons, numbered as the path numbers them; an optional bonus chest is not one of them.
        List<HomeResponse.Stop> stops = unit.lessons().stream()
                .filter(stop -> stop.kind() != LearnLessonKind.BONUS)
                .map(stop -> new HomeResponse.Stop(stop.id(), stop.position(), stop.state(), stop.id().equals(next.id())))
                .toList();
        HomeResponse.Phrase phrase = keyPhrase(next.id());
        String tileHanzi = phrase == null ? null : firstHanzi(phrase.hanzi());
        if (tileHanzi == null) {
            tileHanzi = firstHanzi(next.unitTitleZh());
        }
        return new HomeResponse.NextLesson(
                next.id(),
                next.title(),
                next.kind(),
                level,
                next.unitNumber(),
                next.unitTitle(),
                next.unitTitleZh(),
                next.minutes(),
                next.xpReward(),
                tileHanzi,
                phrase,
                stops,
                planned.map(LearningPlanStep::isQuickReview).orElse(false),
                unit.lessons().stream()
                        .filter(stop -> stop.state() != StopState.DONE && stop.kind().countsAsLesson())
                        .mapToInt(LearnPathResponse.Stop::minutes).sum(),
                // As the plan's page: a unit published since is in the plan while it leads to one of the plan's units.
                PlanViewAssembler.hasUnitNotDone(live));
    }

    /**
     * Every lesson of a level is done and its checkpoint is open: the checkpoint is next, as on the plan, shown with its
     * level (the level's units as the mini path). It is in the plan while the plan has a unit behind it to do. Null
     * when the whole path is finished.
     */
    private static HomeResponse.NextLesson checkpoint(PlanViewAssembler.Live live) {
        return PlanViewAssembler.openCheckpoint(live.path()).map(open -> {
            LearnPathResponse.Unit unit = open.lastUnit();
            LearnPathResponse.Checkpoint checkpoint = open.checkpoint();
            List<HomeResponse.Stop> stops = open.level().units().stream()
                    .map(levelUnit -> new HomeResponse.Stop(levelUnit.id(), levelUnit.number(), stopState(levelUnit.state()),
                            false))
                    .toList();
            return new HomeResponse.NextLesson(checkpoint.id(), checkpoint.title(), LearnLessonKind.CHECKPOINT,
                    open.level().level(), unit.number(), unit.title(), unit.titleZh(), open.minutes(),
                    checkpoint.xpReward(), firstHanzi(unit.titleZh()), null, stops, false, open.minutes(),
                    PlanViewAssembler.hasUnitNotDone(live));
        }).orElse(null);
    }

    /** A unit of the mini path as a stop: done, open or locked. */
    private static StopState stopState(UnitState state) {
        return switch (state) {
            case DONE -> StopState.DONE;
            case ACTIVE -> StopState.AVAILABLE;
            case LOCKED -> StopState.LOCKED;
        };
    }

    /** The shortest full sentence the lesson teaches (with its meaning), else its first word with a meaning. */
    private HomeResponse.Phrase keyPhrase(Long lessonId) {
        return questionRepository.findPhrasesByLessonIdOrderByPositionAscIdAsc(lessonId).stream()
                .filter(phrase -> !TextUtils.isBlankOrSpaces(phrase.hanzi()) && !TextUtils.isBlankOrSpaces(phrase.meaning()))
                .min(Comparator.comparingInt(phrase -> {
                    String text = TextUtils.stripFormSpaces(phrase.hanzi());
                    return text.endsWith("。") || text.endsWith("！") || text.endsWith("？")
                            ? text.codePointCount(0, text.length()) : Integer.MAX_VALUE;
                }))
                .orElse(null);
    }

    private static String firstHanzi(String text) {
        return text.codePoints()
                .filter(codePoint -> Character.UnicodeScript.of(codePoint) == Character.UnicodeScript.HAN)
                .mapToObj(Character::toString)
                .findFirst()
                .orElse(null);
    }

    private static String firstName(String displayName) {
        List<String> words = TextUtils.splitSpaces(displayName);
        return words.isEmpty() ? "" : words.getFirst();
    }
}
