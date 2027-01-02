package com.example.aichinese.service.plan;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;
import com.example.aichinese.entity.enums.PlanFocus;
import com.example.aichinese.entity.enums.PlanGoal;
import com.example.aichinese.entity.enums.PlanPace;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.PlanSelfLevel;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.repository.CoursePackageRepository.PlanClass;
import com.example.aichinese.service.ai.AiExecutionResult;
import com.example.aichinese.service.ai.AiGateway;

/** The rules that decide a plan, and how SparkBot's reply is trusted, without a database. */
class PlanComposerTests {

    /** Mon 18 May 2026. */
    private static final LocalDate TODAY = LocalDate.of(2026, 5, 18);
    /** A lesson with its practice: the units below take 1 to 3 hours each with practice and review. */
    private static final int LESSON_MINUTES = 20;

    private static final PlanCatalogue.Unit HELLO = unit(11L, 1, 1, "Say hello", "你好",
            List.of("Hello and goodbye", "Introduce yourself", "Numbers 1–10"), 2);
    private static final PlanCatalogue.Unit FOOD = unit(12L, 2, 1, "Food and drink", "吃喝",
            List.of("At the canteen", "Ordering drinks", "Paying"), 0);
    private static final PlanCatalogue.Unit AROUND = unit(13L, 3, 1, "Getting around", "出行",
            List.of("Asking the way", "Taking the LRT"), 0);
    private static final PlanCatalogue.Unit SHOPPING = unit(15L, 5, 2, "Shopping", "购物",
            List.of("Clothes and colours", "At the night market"), 0);
    private static final List<PlanCatalogue.Unit> UNITS = List.of(HELLO, FOOD, AROUND, SHOPPING);

    private static final PlanClass JOINED = option(21L, "Mandarin for Beginners",
            "Greetings and numbers for adult beginners", "Speaking", true);
    private static final PlanClass CHATS = option(22L, "Everyday Conversations",
            "Real-life Mandarin for food stalls and getting around", "Listening", false);
    private static final PlanClass UNRELATED = option(23L, "Chinese Characters 101",
            "Strokes and radicals", "Characters", false);
    private static final PlanCatalogue.Catalogue CATALOGUE = new PlanCatalogue.Catalogue(UNITS,
            List.of(JOINED, CHATS, UNRELATED));

    private static final PlanComposer.Placement BRAND_NEW = new PlanComposer.Placement(PlanSelfLevel.NEW_TO_MANDARIN,
            MandarinLevel.NEW_TO_MANDARIN, List.of(), List.of(), 0, false);
    private static final PlanComposer.Placement HEAD_START = new PlanComposer.Placement(PlanSelfLevel.A_LITTLE,
            MandarinLevel.BEGINNER_1, List.of(LevelCheckSkill.VOCABULARY), List.of(LevelCheckSkill.LISTENING), 4, true);
    private static final PlanComposer.Placement STRONG = new PlanComposer.Placement(PlanSelfLevel.THE_BASICS,
            MandarinLevel.BEGINNER_2, List.of(LevelCheckSkill.SENTENCES), List.of(), 5, true);

    @Test
    void goalsMatchWordStartsOnly() {
        assertThat(PlanComposer.matches(PlanGoal.UNDERSTAND_PRICES, "Numbers 1–10")).isTrue();
        assertThat(PlanComposer.matches(PlanGoal.ASK_DIRECTIONS, "Asking the way")).isTrue();
        assertThat(PlanComposer.matches(PlanGoal.ORDER_FOOD, "seafood")).isFalse();
        assertThat(PlanComposer.matches(PlanGoal.NOT_SURE, "anything")).isFalse();
    }

    @Test
    void noPicksUseTheReasonDefaults() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.NOT_SURE), null, PlanPace.HOURS_1_TO_2, List.of());
        assertThat(goal.effectiveGoals()).isEqualTo(PlanReason.TRAVEL.defaultGoals()).hasSize(3);
    }

    @Test
    void theLearnStepsRunFromTheCurrentUnitToTheFurthestGoalInPathOrder() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ASK_DIRECTIONS, PlanGoal.INTRODUCE_MYSELF), null,
                PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Composed plan = compose(goal, BRAND_NEW);
        assertThat(learnIds(plan)).containsExactly(11L, 12L, 13L);
        assertThat(plan.targetLevel()).isEqualTo(MandarinLevel.BEGINNER_1);
        assertThat(plan.steps()).allMatch(step -> step.weekFrom() <= step.weekTo());
    }

    @Test
    void aHeadStartReviewsUnitOneAndAStrongResultReachesBeginnerTwo() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ORDER_FOOD), null, PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Composed headStart = compose(goal, HEAD_START);
        assertThat(step(headStart, 11L).quickReview()).isTrue();
        assertThat(step(headStart, 12L).quickReview()).isFalse();

        PlanComposer.Composed strong = compose(goal, STRONG);
        assertThat(learnIds(strong)).containsExactly(15L);
        assertThat(strong.steps().stream().filter(step -> step.kind() == PlanStepKind.LEARN_UNIT))
                .noneMatch(PlanComposer.Step::quickReview);
        assertThat(strong.targetLevel()).isEqualTo(MandarinLevel.BEGINNER_2);
    }

    @Test
    void joinedClassesAndTheBestOptionalClassBackUpTheUnitTheyMatch() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ORDER_FOOD, PlanGoal.SHORT_CHATS), null, PlanPace.HOURS_1_TO_2,
                List.of(PlanFocus.LISTENING));
        // Everyday Conversations matches food, so it follows the food unit. The joined class matches no goal: it goes with
        // the first unit.
        assertThat(compose(goal, BRAND_NEW).steps()).extracting(PlanComposer.Step::refId)
                .containsExactly(11L, 21L, 12L, 22L);
    }

    @Test
    void aClassMadeForTheReasonComesBeforeOneThatOnlySharesItsWords() {
        // The campus class matches all three goals by "meeting", "canteen" and "your way", yet it is not for travellers.
        PlanClass campus = option(31L, "Mandarin for Campus Life",
                "Campus scenarios: meeting classmates, the canteen and finding your way.", "Study or exchange", false);
        PlanClass travel = option(32L, "Travel Mandarin", "Airport, hotel, metro and restaurant scenes.", "Travel", false);
        PlanClass film = option(33L, "Chinese Through Film", "Film scenes and songs.", "Personal interest", false);
        PlanCatalogue.Catalogue catalogue = new PlanCatalogue.Catalogue(UNITS, List.of(campus, film, travel));

        PlanComposer.Goal covered = goal(
                List.of(PlanGoal.INTRODUCE_MYSELF, PlanGoal.ORDER_FOOD, PlanGoal.ASK_DIRECTIONS), null,
                PlanPace.HOURS_1_TO_2, List.of());
        assertThat(PlanComposer.candidates(covered, BRAND_NEW, catalogue).classes())
                .containsExactly(travel, campus);

        // A finished unit has taught its goals: they do not come back as goals that only a class covers.
        List<PlanCatalogue.Unit> learnt = List.of(unit(11L, 1, 1, "Say hello", "你好", List.of("Introduce yourself"), 1),
                unit(12L, 2, 1, "Food and drink", "吃喝", List.of("At the canteen"), 1), AROUND, SHOPPING);
        assertThat(PlanComposer.candidates(covered, BRAND_NEW, new PlanCatalogue.Catalogue(learnt, catalogue.classes()))
                .classes()).containsExactly(travel, campus);

        // A goal that no Learn unit teaches still comes first: only the film class covers it.
        PlanComposer.Goal media = goal(List.of(PlanGoal.ORDER_FOOD, PlanGoal.ENJOY_MEDIA), null,
                PlanPace.HOURS_1_TO_2, List.of());
        assertThat(PlanComposer.candidates(media, BRAND_NEW, catalogue).classes()).containsExactly(film, travel);

        // A reason of the learner's own has no theme, so the classes rank by the goals they match.
        PlanComposer.Goal other = new PlanComposer.Goal(PlanReason.OTHER, "Family", covered.picks(), null, null,
                PlanPace.HOURS_1_TO_2, List.of());
        assertThat(PlanComposer.candidates(other, BRAND_NEW, catalogue).classes()).containsExactly(campus);
    }

    /** The goals that the levels below their start teach are behind the learner: they must not outweigh the reason. */
    @Test
    void aLearnerPlacedAboveTheirGoalsStillGetsTheClassForTheirReason() {
        PlanClass campus = option(31L, "Mandarin for Campus Life",
                "Campus scenarios: meeting classmates, the canteen and finding your way.", "Study or exchange", false);
        PlanClass travel = option(32L, "Travel Mandarin", "Airport, hotel, metro and restaurant scenes.", "Travel", false);
        PlanCatalogue.Catalogue catalogue = new PlanCatalogue.Catalogue(UNITS, List.of(campus, travel));
        PlanComposer.Goal goal = goal(List.of(PlanGoal.INTRODUCE_MYSELF, PlanGoal.ORDER_FOOD, PlanGoal.ASK_DIRECTIONS),
                null, PlanPace.HOURS_1_TO_2, List.of());

        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, STRONG, catalogue);
        assertThat(candidates.covered()).containsExactlyInAnyOrderElementsOf(goal.effectiveGoals());
        assertThat(candidates.classes()).first().isEqualTo(travel);
        assertThat(classIds(goal, STRONG, catalogue)).containsExactly(32L);
    }

    @Test
    void theRulesKeepTheClassForTheReasonWhenTwoOthersCoverTheSameGoals() {
        PlanClass meetings = option(41L, "First meetings in Mandarin", "Greet a teacher and ask questions.",
                "Everyday life", false);
        PlanClass weekend = option(42L, "Planning a weekend with friends", "Agree on a plan politely.",
                "Everyday life", false);
        PlanClass office = option(43L, "Your first week at work", "Meet your colleagues.", "Work and career", false);
        PlanCatalogue.Catalogue catalogue = new PlanCatalogue.Catalogue(List.of(SHOPPING),
                List.of(meetings, weekend, office));
        PlanComposer.Goal goal = new PlanComposer.Goal(PlanReason.WORK, null, List.of(), null, null,
                PlanPace.HOURS_1_TO_2, List.of());
        assertThat(PlanComposer.candidates(goal, STRONG, catalogue).covered()).isEmpty();
        assertThat(classIds(goal, STRONG, catalogue)).containsExactlyInAnyOrder(41L, 43L);
    }

    @Test
    void aDeadlineShorterThanThePathMakesAFirstMilestone() {
        // Mon 18 May to Mon 1 Jun: 14 days, 2 weeks, while the path needs more at under 30 minutes a day.
        for (int weeks : List.of(1, 2)) {
            PlanComposer.Goal rushed = goal(List.of(PlanGoal.ASK_DIRECTIONS), TODAY.plusDays(weeks * 7L),
                    PlanPace.UNDER_30_MIN, List.of());
            PlanComposer.Composed plan = compose(rushed, BRAND_NEW);
            assertThat(plan.milestoneWeek()).isEqualTo(weeks);
            // The plan has the weeks to its date; the Learn steps after the milestone come later.
            assertThat(plan.totalWeeks()).isEqualTo(weeks);
            assertThat(plan.contentWeeks()).isGreaterThan(weeks);
        }
    }

    @Test
    void theWeeksToAGoalDateAreCalendarWeeksCountingAStartedWeekInFull() {
        assertThat(PlanComposer.weeksToDeadline(TODAY, TODAY.plusDays(1))).isEqualTo(1);
        assertThat(PlanComposer.weeksToDeadline(TODAY, TODAY.plusDays(7))).isEqualTo(1);
        assertThat(PlanComposer.weeksToDeadline(TODAY, TODAY.plusDays(8))).isEqualTo(2);
        assertThat(PlanComposer.weeksToDeadline(TODAY, null)).isNull();
        // Sat 9 May to Sat 18 Jul: 70 days, 10 weeks, and Mon 18 May is in week 2.
        LocalDate saturday = LocalDate.of(2026, 5, 9);
        LocalDate july = LocalDate.of(2026, 7, 18);
        assertThat(PlanComposer.weeksToDeadline(saturday, july)).isEqualTo(10);
        assertThat(PlanComposer.weekOf(saturday, TODAY, 10)).isEqualTo(2);
        assertThat(PlanComposer.weekOf(saturday, saturday.plusDays(6), 10)).isEqualTo(1);
        assertThat(PlanComposer.weekOf(saturday, LocalDate.of(2026, 8, 1), 10)).isEqualTo(10);
        // Mon 18 May to Sat 18 Jul: 61 days, 9 weeks.
        assertThat(PlanComposer.weeksToDeadline(TODAY, july)).isEqualTo(9);
    }

    @Test
    void aPlanHasTheCalendarWeeksToItsDateUpToTwoYearsAway() {
        // Mon 18 May to Wed 18 Nov: 184 days, 27 weeks (relaxed: more weeks than content needs).
        PlanComposer.Composed november = compose(goal(List.of(PlanGoal.ORDER_FOOD), LocalDate.of(2026, 11, 18),
                PlanPace.MINUTES_30_TO_60, List.of()), BRAND_NEW);
        assertThat(november.totalWeeks()).isEqualTo(27);
        assertThat(november.milestoneWeek()).isNull();
        assertThat(november.totalWeeks()).isGreaterThan(november.contentWeeks());
        // The latest date the setup accepts: 730 days, 105 weeks.
        assertThat(compose(goal(List.of(), TODAY.plusDays(PlanComposer.MAX_GOAL_DAYS), PlanPace.HOURS_2_PLUS,
                List.of()), BRAND_NEW).totalWeeks()).isEqualTo(105);
    }

    @Test
    void moreDailyTimeMakesTheLearnStepsShorter() {
        PlanComposer.Composed under30 = compose(
                goal(List.of(PlanGoal.ASK_DIRECTIONS), null, PlanPace.UNDER_30_MIN, List.of()), BRAND_NEW);
        PlanComposer.Composed twoHours = compose(
                goal(List.of(PlanGoal.ASK_DIRECTIONS), null, PlanPace.HOURS_2_PLUS, List.of()), BRAND_NEW);
        assertThat(under30.contentWeeks()).isGreaterThan(twoHours.contentWeeks());
        // Without a date the plan has the Learn steps' weeks and one more for review.
        assertThat(under30.totalWeeks()).isEqualTo(under30.contentWeeks() + 1);
    }

    @Test
    void aLearnerPlacedAtALevelWorksTowardsTheNextOne() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.INTRODUCE_MYSELF), null, PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Composed headStart = compose(goal, HEAD_START);
        assertThat(learnIds(headStart)).containsExactly(11L, 12L, 13L, 15L);
        assertThat(headStart.targetLevel()).isEqualTo(MandarinLevel.BEGINNER_2);
        // A brand-new learner works towards HSK 1 only as far as the goals need.
        PlanComposer.Composed beginner = compose(goal, BRAND_NEW);
        assertThat(learnIds(beginner)).containsExactly(11L);
        assertThat(beginner.targetLevel()).isEqualTo(MandarinLevel.BEGINNER_1);
    }

    /** Not a plan of one unit that is complete after a few lessons, for a goal that only a class teaches. */
    @Test
    void aBeginnerWhoseGoalNoLearnUnitTeachesWorksThroughTheLevel() {
        PlanComposer.Goal media = goal(List.of(PlanGoal.ENJOY_MEDIA), null, PlanPace.HOURS_1_TO_2, List.of());
        assertThat(learnIds(compose(media, BRAND_NEW))).containsExactly(11L, 12L, 13L, 15L)
                .isEqualTo(learnIds(compose(media, HEAD_START)));
    }

    /** Two days before the goal date are two days of study, although the week they start counts in full. */
    @Test
    void aGoalDateDaysAwayLeavesRoomForThoseDaysOnly() {
        PlanComposer.Goal tomorrow = goal(List.of(PlanGoal.ASK_DIRECTIONS), TODAY.plusDays(1), PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Composed rushed = compose(tomorrow, BRAND_NEW);
        assertThat(rushed.milestoneWeek()).isEqualTo(1);
        assertThat(rushed.totalWeeks()).isEqualTo(1);
        assertThat(rushed.steps().getFirst().weekFrom()).isEqualTo(1);
        assertThat(rushed.steps().getLast().weekFrom()).isEqualTo(2);
        assertThat(rushed.steps()).allMatch(step -> step.weekFrom() <= step.weekTo());

        // The same units fit in the whole week that a date seven days away gives.
        PlanComposer.Composed week = compose(goal(List.of(PlanGoal.ASK_DIRECTIONS), TODAY.plusDays(7),
                PlanPace.HOURS_1_TO_2, List.of()), BRAND_NEW);
        assertThat(week.milestoneWeek()).isNull();
        assertThat(week.steps()).allMatch(step -> step.weekTo() == 1);
    }

    @Test
    void aGoalDateThatIsNotAfterThePlansFirstDayIsPlannedAsNoDeadline() {
        PlanComposer.Goal tomorrow = goal(List.of(PlanGoal.ORDER_FOOD), TODAY.plusDays(1), PlanPace.UNDER_30_MIN, List.of());
        assertThat(tomorrow.startingOn(TODAY)).isSameAs(tomorrow);
        assertThat(goal(List.of(), null, PlanPace.UNDER_30_MIN, List.of()).startingOn(TODAY).deadline()).isNull();

        for (LocalDate passed : List.of(TODAY, TODAY.minusDays(30))) {
            PlanComposer.Goal stored = goal(List.of(PlanGoal.ORDER_FOOD), passed, PlanPace.UNDER_30_MIN,
                    List.of(PlanFocus.LISTENING));
            PlanComposer.Goal planned = stored.startingOn(TODAY);
            assertThat(planned.deadline()).isNull();
            assertThat(planned).usingRecursiveComparison().ignoringFields("deadline").isEqualTo(stored);
            // As with "No deadline": no milestone, and a review week after the content.
            PlanComposer.Composed plan = compose(planned, BRAND_NEW);
            assertThat(plan.milestoneWeek()).isNull();
            assertThat(plan.totalWeeks()).isEqualTo(plan.contentWeeks() + 1);
        }
    }

    @Test
    void planPromptRedactsContactsBeforeShorteningClassDescriptions() {
        String prefix = "Travel ".repeat(27);
        var course = option(21L, "Travel", prefix + "private.name@example.com", "Travel", true);
        var goal = goal(List.of(), null, PlanPace.HOURS_1_TO_2, List.of());
        var candidates = PlanComposer.candidates(goal, BRAND_NEW, new PlanCatalogue.Catalogue(UNITS, List.of(course)));
        var gateway = mock(AiGateway.class);
        when(gateway.<PlanComposer.AiDraft>execute(any())).thenReturn(AiExecutionResult.unavailable());

        new PlanAdvisor(gateway).draft(new User(), "session", "en", goal, BRAND_NEW, candidates, TODAY);

        ArgumentCaptor<AiGateway.AiCall<PlanComposer.AiDraft>> sent = ArgumentCaptor.captor();
        verify(gateway).execute(sent.capture());
        assertThat(sent.getValue().userPrompt()).contains(prefix + "[EMAIL]").doesNotContain("private");
    }

    @Test
    void sparkBotOrdersOnlyKnownStepsAndCannotDropALearnUnit() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ORDER_FOOD, PlanGoal.SHORT_CHATS), null, PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, BRAND_NEW, CATALOGUE);
        PlanComposer.AiDraft draft = PlanAdvisor.parse(Map.of(
                "goalTitle", "Eat and chat in KL",
                "summary", "You want to order food and chat.",
                "targetLevel", "HSK_9",
                "steps", List.of(
                        Map.of("id", "C22", "reason", "Live practice for chats."),
                        Map.of("id", "U12", "reason", "Food first."),
                        Map.of("id", "U999", "reason", "Made up."),
                        Map.of("id", "C777", "reason", "Not in the catalogue."),
                        Map.of("id", "U12", "reason", "Twice."),
                        Map.of("id", "u012", "reason", "Twice, spelled differently.")),
                "outcomes", List.of("Order food", "  ", "Chat a little"),
                "unrealistic", false,
                "milestone", "Ignored when realistic."), candidates);

        assertThat(draft.targetLevel()).isNull();
        assertThat(draft.steps()).extracting(PlanComposer.DraftStep::refId).containsExactly(22L, 12L);
        assertThat(draft.outcomes()).containsExactly("Order food", "Chat a little");
        assertThat(draft.milestone()).isNull();

        PlanComposer.Composed plan = PlanComposer.compose(goal, BRAND_NEW, candidates, Optional.of(draft), TODAY);
        // Unit 1 is still there, first; the joined class (21) is kept, and a class SparkBot put before every unit follows it.
        assertThat(plan.steps()).extracting(PlanComposer.Step::refId).containsExactly(11L, 21L, 22L, 12L);
        assertThat(step(plan, 12L).reason()).isEqualTo("Food first.");
        assertThat(step(plan, 11L).reason()).isNull();
    }

    @Test
    void anUnrealisticGoalSparkBotFlagsGetsAMilestoneEvenWithoutADeadline() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.SHORT_CHATS), null, PlanPace.HOURS_2_PLUS, List.of());
        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, BRAND_NEW, CATALOGUE);
        PlanComposer.AiDraft draft = PlanAdvisor.parse(Map.of("summary", "Fluent in a week.", "steps", List.of(),
                "unrealistic", true, "milestone", "First, greet people and introduce yourself."), candidates);
        PlanComposer.Composed plan = PlanComposer.compose(goal, BRAND_NEW, candidates, Optional.of(draft), TODAY);
        // Without a goal date the milestone is the end of the Learn steps, before the review week.
        assertThat(plan.milestoneWeek()).isEqualTo(plan.contentWeeks()).isEqualTo(plan.totalWeeks() - 1);
        assertThat(draft.milestone()).isEqualTo("First, greet people and introduce yourself.");
    }

    @Test
    void classAnchorsReserveJoinedSlotsCapAtThreeAndHonorAiUnitAnchoring() {
        PlanCatalogue.Catalogue richCatalogue = new PlanCatalogue.Catalogue(CATALOGUE.units(), List.of(
                new PlanClass(101L, "Joined One", "Order food and travel", "Travel", null, true),
                new PlanClass(102L, "Joined Two", "Short chats and greetings", "Daily life", null, true),
                new PlanClass(103L, "Optional A", "Short chats with classmates and office colleagues", "Daily life", null, false),
                new PlanClass(104L, "Optional B", "Short chats and media listening conversations", "Daily life", null, false)));
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ORDER_FOOD, PlanGoal.SHORT_CHATS), null, PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, BRAND_NEW, richCatalogue);
        assertThat(candidates.classes()).extracting(PlanClass::id)
                .contains(101L, 102L, 103L, 104L);
        PlanComposer.AiDraft draft = PlanAdvisor.parse(Map.of(
                "summary", "Anchored after Unit 2.",
                "steps", List.of(
                        Map.of("id", "U11", "reason", "Start with tones."),
                        Map.of("id", "U12", "reason", "Then food."),
                        Map.of("id", "C103", "reason", "Practice chatting right after Unit 2."),
                        Map.of("id", "C104", "reason", "Fourth class should be capped out."))), candidates);

        PlanComposer.Composed plan = PlanComposer.compose(goal, BRAND_NEW, candidates, Optional.of(draft), TODAY);
        // The rules place the joined classes, which SparkBot left out: One with the food unit, Two with the first.
        assertThat(plan.steps()).extracting(PlanComposer.Step::refId).containsExactly(11L, 102L, 12L, 101L, 103L);
    }

    @Test
    void targetLevelAcceptsInRangeAiSuggestionsAndFallsBackToCeilingWhenOutOfRange() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ORDER_FOOD), null, PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Placement beginnerOne = new PlanComposer.Placement(
                PlanSelfLevel.THE_BASICS, MandarinLevel.BEGINNER_1, List.of(), List.of(), 5, true);
        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, beginnerOne, CATALOGUE);

        PlanComposer.AiDraft belowPlacement = PlanAdvisor.parse(
                Map.of("summary", "S", "targetLevel", "NEW_TO_MANDARIN", "steps", List.of()), candidates);
        PlanComposer.AiDraft inRange = PlanAdvisor.parse(
                Map.of("summary", "S", "targetLevel", "BEGINNER_1", "steps", List.of()), candidates);
        assertThat(belowPlacement.targetLevel()).isEqualTo(MandarinLevel.NEW_TO_MANDARIN);
        assertThat(inRange.targetLevel()).isEqualTo(MandarinLevel.BEGINNER_1);

        // Below placement is ignored in favour of the plan's ceiling (BEGINNER_2); in-range is kept.
        assertThat(PlanComposer.compose(goal, beginnerOne, candidates, Optional.of(belowPlacement), TODAY).targetLevel())
                .isEqualTo(MandarinLevel.BEGINNER_2);
        assertThat(PlanComposer.compose(goal, beginnerOne, candidates, Optional.of(inRange), TODAY).targetLevel())
                .isEqualTo(MandarinLevel.BEGINNER_1);

        // A brand-new learner with only Level 1 units has a ceiling of BEGINNER_1. "Pre-HSK" is where they start, so it
        // cannot be the target.
        PlanComposer.Candidates levelOneOnly = PlanComposer.candidates(goal, BRAND_NEW, CATALOGUE);
        assertThat(PlanComposer.compose(goal, BRAND_NEW, levelOneOnly, Optional.of(belowPlacement), TODAY).targetLevel())
                .isEqualTo(MandarinLevel.BEGINNER_1);
        // A parsed BEGINNER_2 suggestion above that ceiling must be ignored and fall back to BEGINNER_1.
        PlanComposer.AiDraft aboveCeiling = PlanAdvisor.parse(
                Map.of("summary", "S", "targetLevel", "BEGINNER_2", "steps", List.of()), levelOneOnly);
        assertThat(aboveCeiling.targetLevel()).isEqualTo(MandarinLevel.BEGINNER_2);
        assertThat(PlanComposer.compose(goal, BRAND_NEW, levelOneOnly, Optional.of(aboveCeiling), TODAY).targetLevel())
                .isEqualTo(MandarinLevel.BEGINNER_1);
    }

    /** A plan after the first one starts above the old placement: a target reached long ago is nothing to work towards. */
    @Test
    void theTargetOfAFollowUpPlanLiesInWhatItStillTeaches() {
        PlanCatalogue.Catalogue ahead = new PlanCatalogue.Catalogue(List.of(
                new PlanCatalogue.Unit(31L, 6, 2, "Comparing", "比较", true, 0, "Comparing"),
                new PlanCatalogue.Unit(32L, 9, 3, "Getting around town", "出行", false, 60, "Taking the metro"),
                new PlanCatalogue.Unit(33L, 11, 4, "Planning a team project", "合作", false, 60, "Sharing the work")), List.of());
        PlanComposer.Goal goal = goal(List.of(PlanGoal.TALK_ABOUT_WORK), null, PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, STRONG, ahead);

        for (var suggestion : Map.of("BEGINNER_2", MandarinLevel.INTERMEDIATE, "ELEMENTARY", MandarinLevel.ELEMENTARY).entrySet()) {
            PlanComposer.AiDraft draft = PlanAdvisor.parse(
                    Map.of("summary", "S", "targetLevel", suggestion.getKey(), "steps", List.of()), candidates);
            assertThat(PlanComposer.compose(goal, STRONG, candidates, Optional.of(draft), TODAY).targetLevel())
                    .as(suggestion.getKey()).isEqualTo(suggestion.getValue());
        }
    }

    @Test
    void aClassFollowsItsAuthoredUnitAndOneForLaterTheLastUnitOfThePlan() {
        // The plan ends with Unit 2 ("Food"), which neither class matches by keyword: only bestAfterUnit decides.
        PlanCatalogue.Catalogue authored = new PlanCatalogue.Catalogue(CATALOGUE.units(), List.of(
                new PlanClass(201L, "Chat & Work Class", "Short chats and work office conversation", "Work", 2, false),
                new PlanClass(202L, "Class For Later", "Short chats and watch movies media", "Daily life", 99, false)));
        PlanComposer.Goal goal = goal(
                List.of(PlanGoal.ORDER_FOOD, PlanGoal.SHORT_CHATS, PlanGoal.TALK_ABOUT_WORK),
                null, PlanPace.HOURS_1_TO_2, List.of());
        assertThat(compose(goal, BRAND_NEW, authored).steps()).extracting(PlanComposer.Step::refId)
                .containsExactly(11L, 12L, 201L, 202L);
    }

    @Test
    void ofTwoClassesForTheReasonTheOneThisPlanPreparesForIsChosen() {
        PlanClass later = new PlanClass(211L, "Shopping and Prices", "Bargain at the market.", "Travel", 5, false);
        PlanClass now = new PlanClass(212L, "Travel Mandarin", "Airport, hotel and metro scenes.", "Travel", 2, false);
        PlanCatalogue.Catalogue catalogue = new PlanCatalogue.Catalogue(UNITS, List.of(later, now));
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ORDER_FOOD), null, PlanPace.HOURS_1_TO_2, List.of());

        // A beginner's plan ends with Unit 2, one placed at the second level works through Unit 5.
        assertThat(classIds(goal, BRAND_NEW, catalogue)).containsExactly(212L);
        assertThat(classIds(goal, STRONG, catalogue)).containsExactly(211L);

        // Without another one for the reason, or for a goal nothing else covers, it is named all the same.
        PlanCatalogue.Catalogue onlyLater = new PlanCatalogue.Catalogue(UNITS, List.of(later));
        assertThat(classIds(goal, BRAND_NEW, onlyLater)).containsExactly(211L);
        PlanClass film = new PlanClass(213L, "Chinese Through Film", "Film scenes and songs.", "Personal interest", 5, false);
        PlanComposer.Goal media = goal(List.of(PlanGoal.ORDER_FOOD, PlanGoal.ENJOY_MEDIA), null,
                PlanPace.HOURS_1_TO_2, List.of());
        assertThat(classIds(media, BRAND_NEW, new PlanCatalogue.Catalogue(UNITS, List.of(now, film)))).containsExactly(213L);
    }

    @Test
    void aCompletedUnitAfterARestoredPrerequisiteAddsNoStudyTime() {
        var restored = new PlanCatalogue.Unit(11L, 1, 1, "Welcome", "你好",
                false, 35, "Welcome");
        var done = unit(12L, 2, 1, "Food", "吃喝", List.of("Ordering food"), 1);
        var catalogue = new PlanCatalogue.Catalogue(List.of(restored, done), List.of());
        var goal = goal(List.of(PlanGoal.ORDER_FOOD), TODAY.plusDays(7), PlanPace.UNDER_30_MIN, List.of());
        var plan = compose(goal, BRAND_NEW, catalogue);

        // 35 minutes plus two repeats exactly fills one 105-minute week.
        assertThat(learnIds(plan)).containsExactly(11L, 12L);
        assertThat(plan.contentWeeks()).isOne();
        assertThat(plan.steps()).allMatch(step -> step.weekFrom() == 1 && step.weekTo() == 1);
        assertThat(plan.milestoneWeek()).isNull();
    }

    @Test
    void aPlanWithEveryLearnUnitDoneHoldsOnlyTheJoinedClass() {
        PlanCatalogue.Catalogue allDone = new PlanCatalogue.Catalogue(List.of(
                unit(11L, 1, 1, "Pinyin", "拼音", List.of("Tones"), 1),
                unit(12L, 2, 1, "Food", "点菜", List.of("Order"), 1)),
                CATALOGUE.classes());
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ORDER_FOOD), null, PlanPace.UNDER_30_MIN, List.of());

        PlanComposer.Composed plan = compose(goal, BRAND_NEW, allDone);
        assertThat(plan.steps()).extracting(PlanComposer.Step::refId).containsExactly(21L);
        // A week for the class and the one for review.
        assertThat(plan.totalWeeks()).isEqualTo(2);
    }

    @Test
    void planAdvisorParseSanitizesWorkOnMalformedIdsNewlinesAndCaps() {
        PlanComposer.Goal goal = goal(List.of(PlanGoal.ORDER_FOOD), null, PlanPace.HOURS_1_TO_2, List.of());
        PlanComposer.Candidates candidates = PlanComposer.candidates(goal, BRAND_NEW, CATALOGUE);
        PlanComposer.AiDraft draft = PlanAdvisor.parse(Map.of(
                "goalTitle", "Line 1\nLine 2\t" + "x".repeat(80),
                "summary", "Multi\nline\r\nsummary",
                "workOn", List.of("Tones\nand rhythm", "  ", "Pinyin", "Listening", "Speaking", "Extra fifth"),
                "outcomes", List.of("One\nline", "Two", "Three", "Four", "Five", "Six", "Seven"),
                "steps", List.of(
                        Map.of("id", "", "reason", "empty"),
                        Map.of("id", "U", "reason", "no digits"),
                        Map.of("id", "Uabc", "reason", "non-numeric"),
                        Map.of("id", "X12", "reason", "bad prefix"),
                        Map.of("id", "U11", "reason", "Good\nreason"))), candidates);

        assertThat(draft.goalTitle()).isEqualTo("Line 1 Line 2 " + "x".repeat(46)).hasSize(60);
        assertThat(draft.summary()).isEqualTo("Multi line summary");
        assertThat(draft.workOn()).containsExactly("Tones and rhythm", "Pinyin", "Listening", "Speaking");
        assertThat(draft.outcomes()).hasSize(6).first().isEqualTo("One line");
        assertThat(draft.steps()).singleElement().satisfies(step -> {
            assertThat(step.refId()).isEqualTo(11L);
            assertThat(step.reason()).isEqualTo("Good reason");
        });
    }

    // Fixtures

    private static PlanComposer.Composed compose(PlanComposer.Goal goal, PlanComposer.Placement placement) {
        return compose(goal, placement, CATALOGUE);
    }

    /** The plan of the rules alone, without a draft from SparkBot. */
    private static PlanComposer.Composed compose(
            PlanComposer.Goal goal, PlanComposer.Placement placement, PlanCatalogue.Catalogue catalogue) {
        return PlanComposer.compose(goal, placement, PlanComposer.candidates(goal, placement, catalogue),
                Optional.empty(), TODAY);
    }

    private static PlanComposer.Step step(PlanComposer.Composed plan, long refId) {
        return plan.steps().stream().filter(step -> step.refId() == refId).findFirst().orElseThrow();
    }

    private static List<Long> classIds(
            PlanComposer.Goal goal, PlanComposer.Placement placement, PlanCatalogue.Catalogue catalogue) {
        return compose(goal, placement, catalogue).steps().stream()
                .filter(step -> step.kind() == PlanStepKind.CLASS).map(PlanComposer.Step::refId).toList();
    }

    private static List<Long> learnIds(PlanComposer.Composed plan) {
        return plan.steps().stream().filter(step -> step.kind() == PlanStepKind.LEARN_UNIT)
                .map(PlanComposer.Step::refId).toList();
    }

    private static PlanComposer.Goal goal(List<PlanGoal> picks, LocalDate deadline, PlanPace pace, List<PlanFocus> focus) {
        return new PlanComposer.Goal(PlanReason.TRAVEL, null, picks, null, deadline, pace, focus);
    }

    private static PlanCatalogue.Unit unit(
            Long id, int number, int level, String title, String titleZh, List<String> lessons, int done) {
        return new PlanCatalogue.Unit(id, number, level, title, titleZh, lessons.size() == done,
                (lessons.size() - done) * LESSON_MINUTES, String.join(", ", lessons));
    }

    private static PlanClass option(Long id, String title, String description, String topic, boolean joined) {
        return new PlanClass(id, title, description, topic, null, joined);
    }
    @Test
    void theTaskPrecedesThemeAndAWordIsNotMastery() {
        var choices = List.of(
                option(91L, "Ordering tea and dining out", "Order a meal", "Daily life", false),
                option(92L, "At the airport", "Take a taxi", "Travel", false),
                option(93L, "University registration", "Enrolment", "Study or exchange", false),
                option(94L, "First date", "Suggest a meeting", "Personal interest", false),
                option(95L, "Taking orders", "As a waiter", "Work and career", false));
        var catalogue = new PlanCatalogue.Catalogue(List.of(
                unit(1L, 1, 1, "First sentences", "句子", List.of("Want · 想 要"), 0)), choices);
        for (var reason : List.of(com.example.aichinese.entity.enums.PlanReason.TRAVEL,
                com.example.aichinese.entity.enums.PlanReason.EVERYDAY)) {
            var goal = new PlanComposer.Goal(reason, null, List.of(PlanGoal.ORDER_FOOD), null, null,
                    PlanPace.HOURS_1_TO_2, List.of());
            var pool = PlanComposer.candidates(goal, BRAND_NEW, catalogue);
            assertThat(pool.covered()).isEmpty();
            assertThat(pool.classes().getFirst().id()).isEqualTo(91L);
        }
        var cases = java.util.Map.of("我要去上大学", 93L, "约对方去喝咖啡", 94L, "服务员替客人点餐", 95L,
                "我想自己点餐", 91L, "pendaftaran universiti", 93L, "ask someone out", 94L);
        cases.forEach((words, id) -> {
            var goal = new PlanComposer.Goal(com.example.aichinese.entity.enums.PlanReason.OTHER,
                    words, List.of(), null, null, PlanPace.HOURS_1_TO_2, List.of());
            var pool = PlanComposer.candidates(goal, BRAND_NEW, catalogue);
            assertThat(pool.classes().getFirst().id()).as(words).isEqualTo(id);
        });
    }
}
