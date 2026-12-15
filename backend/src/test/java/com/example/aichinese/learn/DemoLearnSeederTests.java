package com.example.aichinese.learn;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.stream.Collectors;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.example.aichinese.config.seed.DemoLearnSeeder;
import com.example.aichinese.config.seed.DemoPersonas;
import com.example.aichinese.dto.learn.LearnPathResponse;
import com.example.aichinese.dto.learn.MistakeListResponse;
import com.example.aichinese.dto.learn.ProgressOverviewResponse;
import com.example.aichinese.dto.learn.SkillProgressResponse;
import com.example.aichinese.dto.learn.TodayResponse;
import com.example.aichinese.dto.learn.UnitState;
import com.example.aichinese.entity.PointsTransaction;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.RewardBadge;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.PointsTransactionRepository;
import com.example.aichinese.repository.PracticeCompletionRepository;
import com.example.aichinese.repository.StudentProfileRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.RefreshTokenService;
import com.example.aichinese.service.RewardRules;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.service.learn.LearnPathService;
import com.example.aichinese.service.learn.MistakeService;
import com.example.aichinese.service.learn.ProgressOverviewService;
import com.example.aichinese.service.learn.SkillProgressService;
import com.example.aichinese.service.learn.XpService;
import com.example.aichinese.support.DemoProfileTest;
import com.example.aichinese.support.TestPrincipals;

/** The demo histories read through the real services, as the student pages show them. */
@DemoProfileTest
class DemoLearnSeederTests {

    @Autowired
    private DemoLearnSeeder demoLearnSeeder;

    @Autowired
    private RefreshTokenService refreshTokenService;

    @Autowired
    private StudentProfileRepository studentProfileRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private LearnLessonCompletionRepository completionRepository;

    @Autowired
    private LearnPathService learnPathService;

    @Autowired
    private XpService xpService;

    @Autowired
    private MistakeService mistakeService;

    @Autowired
    private ProgressOverviewService progressOverviewService;

    @Autowired
    private SkillProgressService skillProgressService;

    @Autowired
    private PointsTransactionRepository pointsTransactionRepository;

    @Autowired
    private PracticeCompletionRepository practiceCompletionRepository;

    @Autowired
    private LearnClock clock;

    @Test
    void amiraIsInUnitOneWithASevenDayStreakAndSixMistakesWaiting() {
        StudentProfile amira = student(DemoPersonas.STUDENT);
        SecurityUserDetails amiraPrincipal =
                TestPrincipals.signedIn(refreshTokenService, userRepository, DemoPersonas.STUDENT);

        LearnPathResponse path = learnPathService.path(amira);
        assertThat(path.completedLessons()).isEqualTo(2);
        assertThat(path.nextLesson().title()).isEqualTo("Initials 1 · b p m f and more");
        // Unit 1's 7 lessons: its bonus chest is no lesson.
        assertThat(path.levels().get(0).units().get(0).lessonCount()).isEqualTo(7);
        // The 45 lessons of the path less Units 7 and 8, which are drafts students do not see (25 + 5 + 5).
        assertThat(path.levels().stream().flatMap(level -> level.units().stream())
                .mapToInt(LearnPathResponse.Unit::lessonCount).sum()).isEqualTo(35);

        TodayResponse today = xpService.today(amiraPrincipal);
        assertThat(today.dailyGoalXp()).isEqualTo(30);
        assertThat(today.todayXp()).isEqualTo(20);
        assertThat(today.goalReached()).isFalse();
        assertThat(xpService.streak(amira).current()).isEqualTo(7);
        assertThat(today.week()).filteredOn(TodayResponse.Day::goalReached).hasSize(6);
        MistakeListResponse mistakes = mistakeService.list(amiraPrincipal, null, 0, 20);
        assertThat(mistakes.all()).isEqualTo(6);
        assertThat(mistakes.learn()).isEqualTo(2);
        assertThat(mistakes.practice()).isEqualTo(4);

        ProgressOverviewResponse progress = progressOverviewService.overview(amiraPrincipal, null);
        assertThat(progress.totalXp()).isEqualTo(279);
        assertThat(progress.level()).isEqualTo(3);
        assertThat(progress.badges()).filteredOn(ProgressOverviewResponse.BadgeView::earned).hasSize(5);

        long completions = completionRepository.countByStudentId(amira.getId());
        demoLearnSeeder.run();
        assertThat(completionRepository.countByStudentId(amira.getId())).isEqualTo(completions);
        var day = clock.today();
        assertThat(xpService.dailyProgress(student(DemoPersonas.NUR_AISYAH), day).todayXp()).isZero();
        var yesterday = xpService.dailyProgress(amira, day.minusDays(1));
        assertThat(yesterday.week().getLast().date()).isEqualTo(day.minusDays(1));
        assertThat(yesterday.week().getLast().goalReached()).isTrue();
    }

    @Test
    void amiraHasASpreadOfSkillsWithListeningTheWeakest() {
        SkillProgressResponse skills = skillProgressService.skills(
                TestPrincipals.signedIn(refreshTokenService, userRepository, DemoPersonas.STUDENT));
        assertThat(skills.skills()).extracting(SkillProgressResponse.SkillRow::skill).containsExactly(
                SkillProgressResponse.Skill.VOCABULARY, SkillProgressResponse.Skill.LISTENING,
                SkillProgressResponse.Skill.CHARACTERS, SkillProgressResponse.Skill.SENTENCES);
        // Each skill gained some in the last 7 days (the streak days are the days she practised most); the tracing sets
        // of this week (日月, 你好, 学) lift Characters most, while the listening sets she finished with a mistake keep
        // Listening the weakest.
        assertThat(skills.skills()).extracting(SkillProgressResponse.SkillRow::percent).containsExactly(44, 18, 44, 21);
        assertThat(skills.skills()).extracting(SkillProgressResponse.SkillRow::weeklyChange).containsExactly(31, 9, 33, 16);
        assertThat(skills.weakest()).isEqualTo(SkillProgressResponse.Skill.LISTENING);

        SkillProgressResponse nobody = skillProgressService.skills(
                TestPrincipals.signedIn(refreshTokenService, userRepository, DemoPersonas.NUR_AISYAH));
        assertThat(nobody.weakest()).isNull();
        assertThat(nobody.skills()).allSatisfy(row -> {
            assertThat(row.percent()).isZero();
            assertThat(row.weeklyChange()).isZero();
        });
    }

    /**
     * The histories follow the daily-goal rule: a day is a goal day (+5 XP and a streak day) exactly when the XP earned
     * that day reaches the goal of that day (the default 20 XP; Amira's 30 today), and the streak is the run of goal
     * days. The total is the sum of the XP written.
     */
    @Test
    void everyGoalDayHasTheXpThatReachesTheGoalAndNoOtherDayDoes() {
        LocalDate today = clock.today();
        Map<Long, List<PointsTransaction>> byStudent = pointsTransactionRepository.findAll().stream()
                .collect(Collectors.groupingBy(transaction -> transaction.getStudent().getId()));
        List<Integer> bestStreaks = new ArrayList<>();
        for (DemoPersonas.Persona persona : List.of(DemoPersonas.STUDENT, DemoPersonas.CHEN_HAO, DemoPersonas.ZHANG_YI,
                DemoPersonas.NUR_AISYAH)) {
            bestStreaks.add(verifyStudentHistory(persona, byStudent, today));
        }
        // Amira's 7-day streak, Chen Hao's 2 days, Zhang Yi's 3 days two weeks ago, none for Nur Aisyah.
        assertThat(bestStreaks).containsExactly(7, 2, 3, 0);
    }

    private int verifyStudentHistory(
            DemoPersonas.Persona persona, Map<Long, List<PointsTransaction>> byStudent, LocalDate today) {
        StudentProfile student = student(persona);
        Map<LocalDate, Integer> earned = new TreeMap<>();
        Map<LocalDate, Integer> totalByDay = new TreeMap<>();
        Set<LocalDate> goalDays = new TreeSet<>();
        for (PointsTransaction transaction : byStudent.getOrDefault(student.getId(), List.of())) {
            LocalDate day = clock.dayOf(transaction.getCreatedAt());
            int points = transaction.getPointsDelta();
            totalByDay.merge(day, points, Integer::sum);
            if (XpService.SOURCE_DAILY_GOAL.equals(transaction.getSourceType())) {
                assertThat(LocalDate.ofEpochDay(transaction.getSourceId())).as(persona.email()).isEqualTo(day);
                assertThat(goalDays.add(day)).as(persona.email() + " duplicate daily goal on " + day).isTrue();
            } else {
                earned.merge(day, points, Integer::sum);
            }
        }
        earned.forEach((day, xp) -> {
            int goal = day.equals(today) ? student.getDailyGoalXp() : 20;
            assertThat(goalDays.contains(day)).as(persona.email() + " " + day + ": " + xp + " XP")
                    .isEqualTo(xp >= goal);
        });
        assertThat(earned.keySet()).as(persona.email()).containsAll(goalDays);
        // The XP badges are dated on the day the total reached them.
        Map<RewardBadge, LocalDate> reached = new EnumMap<>(RewardBadge.class);
        int total = 0;
        for (Map.Entry<LocalDate, Integer> day : totalByDay.entrySet()) {
            total += day.getValue();
            if (total >= RewardRules.XP_STARTER_THRESHOLD) {
                reached.putIfAbsent(RewardBadge.XP_STARTER, day.getKey());
            }
            if (total >= RewardRules.XP_300_THRESHOLD) {
                reached.putIfAbsent(RewardBadge.XP_300, day.getKey());
            }
        }
        int best = 0;
        int run = 0;
        LocalDate last = null;
        for (LocalDate day : goalDays) {
            run = last != null && last.plusDays(1).equals(day) ? run + 1 : 1;
            best = Math.max(best, run);
            last = day;
        }
        long finishedLessons = completionRepository.countByStudentIdAndLessonKinds(
                student.getId(), List.of(LearnLessonKind.LESSON, LearnLessonKind.REVIEW));
        long finishedSets = practiceCompletionRepository.countFinishedSets(student.getId());
        long finishedTotal = finishedLessons + finishedSets;
        boolean finishedAnyUnit = learnPathService.path(student).levels().stream()
                .flatMap(level -> level.units().stream())
                .anyMatch(unit -> unit.state() == UnitState.DONE);
        assertThat(total).as(persona.email()).isEqualTo(student.getTotalPoints());
        SecurityUserDetails principal = TestPrincipals.signedIn(refreshTokenService, userRepository, persona);
        for (ProgressOverviewResponse.BadgeView badge : progressOverviewService.overview(principal, null).badges()) {
            switch (badge.key()) {
                case XP_STARTER, XP_300 -> assertThat(badge.earned() ? clock.dayOf(badge.earnedAt()) : null)
                        .as(persona.email() + " " + badge.key())
                        .isEqualTo(reached.get(badge.key()));
                case FIRST_STEPS -> assertThat(badge.earned()).as(persona.email() + " FIRST_STEPS")
                        .isEqualTo(finishedTotal >= 1);
                case LESSON_FINISHER -> assertThat(badge.earned()).as(persona.email() + " LESSON_FINISHER")
                        .isEqualTo(finishedTotal >= RewardRules.LESSON_FINISHER_COUNT);
                case UNIT_CHAMPION -> assertThat(badge.earned()).as(persona.email() + " UNIT_CHAMPION")
                        .isEqualTo(finishedAnyUnit);
                case STREAK_EXPLORER -> assertThat(badge.earned()).as(persona.email() + " STREAK_EXPLORER")
                        .isEqualTo(best >= RewardRules.STREAK_EXPLORER_DAYS);
                case TEN_DAY_STREAK -> assertThat(badge.earned()).as(persona.email() + " TEN_DAY_STREAK")
                        .isEqualTo(best >= RewardRules.TEN_DAY_STREAK_DAYS);
                case QUIZ_STAR -> assertThat(badge.earned()).as(persona.email() + " QUIZ_STAR")
                        .isEqualTo(persona == DemoPersonas.STUDENT || persona == DemoPersonas.CHEN_HAO);
            }
        }

        XpService.StreakState streak = xpService.streak(student);
        assertThat(streak.best()).as(persona.email()).isEqualTo(best);
        assertThat(streak.current()).as(persona.email())
                .isEqualTo(last != null && !last.isBefore(today.minusDays(1)) ? run : 0);
        return best;
    }

    private StudentProfile student(DemoPersonas.Persona persona) {
        return studentProfileRepository.findByUserEmail(persona.email()).orElseThrow();
    }
}
