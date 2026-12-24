package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;

import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.learn.DailyGoalChangeResponse;
import com.example.aichinese.dto.learn.DailyGoalResponse;
import com.example.aichinese.dto.learn.LessonCompleteResponse.DailyReview;
import com.example.aichinese.dto.learn.ProgressOverviewResponse.XpSource;
import com.example.aichinese.dto.learn.RewardSummaryResponse;
import com.example.aichinese.dto.learn.TodayResponse;
import com.example.aichinese.dto.learn.XpResultResponse;
import com.example.aichinese.entity.Badge;
import com.example.aichinese.entity.DailyStreak;
import com.example.aichinese.entity.PointsTransaction;
import com.example.aichinese.entity.StudentBadge;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.RewardBadge;
import com.example.aichinese.repository.BadgeRepository;
import com.example.aichinese.repository.DailyStreakRepository;
import com.example.aichinese.repository.LearnLessonCompletionRepository;
import com.example.aichinese.repository.LearningMistakeRepository;
import com.example.aichinese.repository.PointsTransactionRepository;
import com.example.aichinese.repository.PracticeCompletionRepository;
import com.example.aichinese.repository.StudentBadgeRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.RewardRules;
import com.example.aichinese.service.StudentLearningAccessService;

import lombok.RequiredArgsConstructor;

/**
 * XP, the daily goal, the streak and badges. Every XP award goes through an {@link XpSession}, which holds the
 * student's row lock, writes points transactions once per source (a repeated award writes nothing, and
 * UNIQUE(student, source) backs that up), and on {@link XpSession#finish()} pays the daily-goal bonus when today's XP
 * first reaches the goal, extends the streak (a streak day is a day the goal was reached) and awards the badges the new
 * totals earn.
 */
@Service
@RequiredArgsConstructor
public class XpService {

    public static final String SOURCE_LEARN_LESSON = "LEARN_LESSON";
    public static final String SOURCE_MISTAKES_REVIEW = "MISTAKES_REVIEW";
    public static final String SOURCE_DAILY_GOAL = "DAILY_GOAL";
    private static final String REVIEW_PREFIX = "LESSON_REVIEW#";

    private static final int WEEK_DAYS = 7;
    private final PointsTransactionRepository pointsTransactionRepository;
    private final DailyStreakRepository dailyStreakRepository;
    private final BadgeRepository badgeRepository;
    private final StudentBadgeRepository studentBadgeRepository;
    private final LearnLessonCompletionRepository lessonCompletionRepository;
    private final PracticeCompletionRepository practiceCompletionRepository;
    private final LearningMistakeRepository mistakeRepository;
    private final LearnerNotifications learnerNotifications;
    private final LearnClock clock;
    private final StudentLearningAccessService accessService;

    /**
     * Starts awarding inside the caller's transaction, which must be read committed: the XP and badge lookups after the
     * student lock then see the awards committed while the caller waited for it, and the locked lookup of a learner's
     * missing streak row locks no index gap, which another learner's first streak could share and deadlock on.
     */
    public XpSession begin(StudentProfile student) {
        return new XpSession(accessService.lockProfile(student));
    }

    /**
     * Locks the learner so concurrent quiz submissions can award the same badge only once.
     *
     * @return whether the badge is new
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public boolean awardBadge(StudentProfile student, RewardBadge rewardBadge) {
        StudentProfile locked = accessService.lockProfile(student);
        String badgeName = rewardBadge.badgeName();
        if (studentBadgeRepository.existsByStudentIdAndBadgeName(locked.getId(), badgeName)) {
            return false;
        }
        saveStudentBadge(locked, badgeName, clock.serverNow());
        return true;
    }

    // Reads

    /** What the student sidebar shows: total XP and the current streak (or that there was one). */
    @Transactional(readOnly = true)
    public RewardSummaryResponse rewardSummary(SecurityUserDetails currentUser) {
        StudentProfile student = accessService.requireStudent(currentUser);
        Instant now = clock.now();
        LocalDate day = clock.dayAt(now);
        StreakState streak = streak(student, day);
        return new RewardSummaryResponse(student.getTotalPoints(), streak.current(), streak.best(), day,
                clock.millisUntilNextDay(now));
    }

    /** Days (in {@code [from, to]}) on which the student reached the daily goal. */
    Set<LocalDate> goalDays(StudentProfile student, LocalDate from, LocalDate to) {
        return pointsTransactionRepository.findSourceIdsBetween(
                        student.getId(), SOURCE_DAILY_GOAL, from.toEpochDay(), to.toEpochDay()).stream()
                .map(LocalDate::ofEpochDay)
                .collect(Collectors.toSet());
    }

    /** Group the learner's ledger using the same day boundaries as Home, including days below the target. */
    Map<LocalDate, Map<XpSource, Integer>> xpByDay(StudentProfile student, LocalDate from, LocalDate until) {
        Map<LocalDate, Map<XpSource, Integer>> days = new TreeMap<>();
        for (var award : pointsTransactionRepository.findAwardsBetween(student.getId(), clock.startOf(from), clock.startOf(until))) {
            days.computeIfAbsent(clock.dayOf(award.at()), ignored -> new EnumMap<>(XpSource.class))
                    .merge(category(award.source()), award.points(), Math::addExact);
        }
        return days;
    }

    private static XpSource category(String source) {
        return switch (source) {
            case SOURCE_LEARN_LESSON -> XpSource.LEARN;
            case SOURCE_MISTAKES_REVIEW -> XpSource.MISTAKES;
            case SOURCE_DAILY_GOAL -> XpSource.DAILY_GOAL;
            case String type when type.startsWith(REVIEW_PREFIX) -> XpSource.LESSON_REVIEW;
            case String type when type.startsWith("PRACTICE_") -> XpSource.PRACTICE;
            case null, default -> XpSource.OTHER;
        };
    }

    StreakState streak(StudentProfile student, LocalDate today) {
        return dailyStreakRepository.findByStudentId(student.getId())
                .map(streak -> new StreakState(
                        RewardRules.currentStreak(streak.getLastLearningDate(), streak.getCurrentStreak(), today),
                        streak.getBestStreak()))
                .orElse(new StreakState(0, 0));
    }

    @Transactional(readOnly = true)
    public TodayResponse today(SecurityUserDetails currentUser) {
        StudentProfile student = accessService.requireStudent(currentUser);
        return dailyProgress(student, goalWeek(student, clock.today()));
    }

    /** The last seven platform days, oldest first. Home and its plan summary share this single ledger read. */
    @Transactional(readOnly = true)
    public List<TodayResponse.Day> goalWeek(StudentProfile student, LocalDate today) {
        LocalDate weekStart = today.minusDays(WEEK_DAYS - 1L);
        Set<LocalDate> reached = goalDays(student, weekStart, today);
        return weekStart.datesUntil(today.plusDays(1))
                .map(day -> new TodayResponse.Day(day, reached.contains(day))).toList();
    }

    @Transactional(readOnly = true)
    public TodayResponse dailyProgress(StudentProfile student, List<TodayResponse.Day> week) {
        LocalDate today = week.getLast().date();
        int earned = todayXp(student, today);
        return new TodayResponse(
                student.getDailyGoalXp(),
                earned,
                earned >= student.getDailyGoalXp(),
                week,
                mistakeRepository.countByStudentIdAndClearedAtIsNull(student.getId()),
                dailyReview(student, today));
    }

    // Scoping the source type to the platform day makes the existing unique award constraint cover
    // each (student, day, lesson), independently of first-completion XP.
    private static String reviewSource(LocalDate day) {
        return REVIEW_PREFIX + day.toEpochDay();
    }

    private boolean reviewsAvailable(StudentProfile student, LocalDate day) {
        return pointsTransactionRepository.countByStudentIdAndSourceType(student.getId(), reviewSource(day))
                < RewardRules.DAILY_REVIEW_LIMIT;
    }

    private TodayResponse.Review dailyReview(StudentProfile student, LocalDate day) {
        if (!reviewsAvailable(student, day)) {
            return null;
        }
        return lessonCompletionRepository.reviewCandidates(student.getId(), clock.startOf(day),
                        LearnLessonKind.COUNTED_AS_LESSONS, reviewSource(day), Pageable.ofSize(1)).stream()
                .findFirst()
                .map(lesson -> new TodayResponse.Review(lesson.getId(), lesson.getTitle(),
                        RewardRules.DAILY_REVIEW_XP, RewardRules.DAILY_REVIEW_LIMIT))
                .orElse(null);
    }

    @Transactional(readOnly = true)
    public DailyGoalResponse dailyGoalOf(SecurityUserDetails currentUser) {
        return dailyGoalOf(accessService.requireStudent(currentUser));
    }

    private static DailyGoalResponse dailyGoalOf(StudentProfile student) {
        return new DailyGoalResponse(student.getDailyGoalXp());
    }

    /**
     * Changes the daily goal. A lower goal that today's XP already meets counts as reached today (bonus and streak),
     * the same as reaching it with the next lesson, and the result says what that earned.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public DailyGoalChangeResponse changeDailyGoal(SecurityUserDetails currentUser, Integer dailyGoalXp) {
        if (!RewardRules.isDailyGoalOption(dailyGoalXp)) {
            throw new ResponseStatusException(BAD_REQUEST, "Daily goal must be 10, 20 or 30 XP.");
        }
        XpSession session = begin(accessService.requireStudent(currentUser));
        session.student().setDailyGoalXp(dailyGoalXp);
        XpResultResponse reached = session.finish();
        return new DailyGoalChangeResponse(dailyGoalXp, reached.bonusXp(), reached.newBadges(),
                reached.rankUp());
    }

    private int todayXp(StudentProfile student, LocalDate today) {
        return Math.toIntExact(pointsTransactionRepository.sumBetween(
                student.getId(), clock.startOf(today), clock.startOf(today.plusDays(1))));
    }

    private void saveStudentBadge(StudentProfile student, String badgeName, LocalDateTime at) {
        Badge badge = badgeRepository.findByName(badgeName).orElseThrow();
        StudentBadge studentBadge = new StudentBadge();
        studentBadge.setStudent(student);
        studentBadge.setBadge(badge);
        studentBadge.setAwardedAt(at);
        studentBadge.setCreatedAt(at);
        studentBadge.setUpdatedAt(at);
        studentBadgeRepository.save(studentBadge);
    }

    /** The streak as it stands today and the best streak. */
    record StreakState(int current, int best) {
    }

    /** One request's awards for one locked student. */
    public final class XpSession {

        private final StudentProfile student;
        /** The total XP before this request's awards: a rank passed since then is a rank-up. */
        private final int startXp;
        /** Single instant captured at session start so transaction timestamps and platform day never skew across midnight. */
        private final LocalDate sessionDay;
        private final LocalDateTime sessionTimestamp;
        private final List<RewardBadge> newBadges = new ArrayList<>();
        /** Loaded lazily on the first badge check so a session runs at most one earned-badges lookup. */
        private Set<String> earnedBadgeNames;
        private int xpEarned;
        private boolean finishedSomething;

        private XpSession(StudentProfile student) {
            this.student = student;
            this.startXp = student.getTotalPoints();
            Instant now = clock.now().truncatedTo(ChronoUnit.MICROS);
            this.sessionDay = clock.dayAt(now);
            this.sessionTimestamp = clock.serverTimeAt(now);
        }

        public StudentProfile student() {
            return student;
        }

        LocalDate sessionDay() {
            return sessionDay;
        }

        LocalDateTime sessionTimestamp() {
            return sessionTimestamp;
        }

        /** Awards XP once per source: a source that was already paid writes nothing. */
        public void award(String sourceType, Long sourceId, int xp, String title) {
            xpEarned += awardOnce(sourceType, sourceId, xp, title);
        }

        /**
         * Pays a perfect replay of a lesson first finished before today, or says why it paid nothing. Null for a lesson
         * that has no review XP today: finished today, or paid already. The student lock serializes the daily cap across
         * simultaneous finishes of different lessons.
         */
        DailyReview review(Long lessonId, LocalDateTime firstCompletedAt, String title, boolean perfect) {
            String source = reviewSource(sessionDay);
            if (!firstCompletedAt.isBefore(clock.startOf(sessionDay))
                    || pointsTransactionRepository.existsByStudentIdAndSourceTypeAndSourceId(student.getId(), source, lessonId)) {
                return null;
            }
            DailyReview.Outcome outcome = DailyReview.Outcome.LIMIT_REACHED;
            if (reviewsAvailable(student, sessionDay)) {
                outcome = perfect ? DailyReview.Outcome.EARNED : DailyReview.Outcome.OPEN;
            }
            if (outcome == DailyReview.Outcome.EARNED) {
                award(source, lessonId, RewardRules.DAILY_REVIEW_XP, title);
            }
            return new DailyReview(outcome, RewardRules.DAILY_REVIEW_XP, RewardRules.DAILY_REVIEW_LIMIT);
        }

        /** A lesson or set was finished: First Steps and Lesson Finisher are checked on finish. */
        public void finishedLessonOrSet() {
            finishedSomething = true;
        }

        public void badge(RewardBadge rewardBadge) {
            String badgeName = rewardBadge.badgeName();
            if (earnedBadges().add(badgeName)) {
                saveStudentBadge(student, badgeName, sessionTimestamp);
                newBadges.add(rewardBadge);
            }
        }

        private Set<String> earnedBadges() {
            if (earnedBadgeNames == null) {
                earnedBadgeNames = new HashSet<>(studentBadgeRepository.findBadgeNamesByStudentId(student.getId()));
            }
            return earnedBadgeNames;
        }

        /**
         * Pays the daily-goal bonus when reached, extends the streak, awards the badges earned and, when the XP took the
         * learner past a rank threshold, says so (with a "You reached Rank N" notification).
         */
        public XpResultResponse finish() {
            LocalDate today = sessionDay;
            int goal = student.getDailyGoalXp();
            int todayXp = todayXp(student, today);
            int bonus = 0;
            if (todayXp >= goal) {
                bonus = awardOnce(SOURCE_DAILY_GOAL, today.toEpochDay(), RewardRules.DAILY_GOAL_BONUS_XP, "Daily goal reached");
                // Also without the bonus, which is paid once a day: the goal may have been raised and reached again.
                learnerNotifications.dailyGoalReached(student.getUser());
            }
            int streak = bonus > 0 ? extendStreak(today) : streak(student, today).current();
            int totalXp = student.getTotalPoints();
            if (totalXp >= RewardRules.XP_STARTER_THRESHOLD) {
                badge(RewardBadge.XP_STARTER);
            }
            if (totalXp >= RewardRules.XP_300_THRESHOLD) {
                badge(RewardBadge.XP_300);
            }
            if (finishedSomething && (!earnedBadges().contains(RewardBadge.FIRST_STEPS.badgeName())
                    || !earnedBadges().contains(RewardBadge.LESSON_FINISHER.badgeName()))) {
                long finished = lessonCompletionRepository.countByStudentIdAndLessonKinds(
                        student.getId(), LearnLessonKind.COUNTED_AS_LESSONS)
                        + practiceCompletionRepository.countFinishedSets(student.getId());
                if (finished >= 1) {
                    badge(RewardBadge.FIRST_STEPS);
                }
                if (finished >= RewardRules.LESSON_FINISHER_COUNT) {
                    badge(RewardBadge.LESSON_FINISHER);
                }
            }
            return new XpResultResponse(xpEarned, bonus, todayXp + bonus, goal, todayXp + bonus >= goal, streak,
                    newBadges, rankUp(totalXp));
        }

        private XpResultResponse.RankUp rankUp(int totalXp) {
            int rank = RewardRules.levelFor(totalXp);
            if (rank <= RewardRules.levelFor(startXp)) {
                return null;
            }
            learnerNotifications.rankReached(student.getUser(), rank);
            return new XpResultResponse.RankUp(rank, RewardRules.rankXp(rank), RewardRules.rankXp(rank + 1));
        }

        private int awardOnce(String sourceType, Long sourceId, int xp, String title) {
            if (xp <= 0 || pointsTransactionRepository.existsByStudentIdAndSourceTypeAndSourceId(
                    student.getId(), sourceType, sourceId)) {
                return 0;
            }
            PointsTransaction transaction = new PointsTransaction();
            transaction.setStudent(student);
            transaction.setPointsDelta(xp);
            transaction.setReason(title);
            transaction.setSourceType(sourceType);
            transaction.setSourceId(sourceId);
            transaction.setCreatedAt(sessionTimestamp);
            transaction.setUpdatedAt(sessionTimestamp);
            pointsTransactionRepository.save(transaction);
            student.setTotalPoints(Math.addExact(student.getTotalPoints(), xp));
            return xp;
        }

        private int extendStreak(LocalDate today) {
            DailyStreak streak = dailyStreakRepository.findLockedByStudentId(student.getId()).orElseGet(() -> {
                DailyStreak created = new DailyStreak();
                created.setStudent(student);
                return created;
            });
            int next = RewardRules.nextStreak(streak.getLastLearningDate(), streak.getCurrentStreak(), today);
            streak.setCurrentStreak(next);
            streak.setBestStreak(Math.max(streak.getBestStreak(), next));
            streak.setLastLearningDate(today);
            dailyStreakRepository.save(streak);
            if (next >= RewardRules.STREAK_EXPLORER_DAYS) {
                badge(RewardBadge.STREAK_EXPLORER);
            }
            if (next >= RewardRules.TEN_DAY_STREAK_DAYS) {
                badge(RewardBadge.TEN_DAY_STREAK);
            }
            return next;
        }
    }
}
