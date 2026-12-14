package com.example.aichinese.service.classes;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.LessonProgress;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizAttempt;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.VideoProgress;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.repository.ClassActivityCompletionRepository;
import com.example.aichinese.repository.LessonProgressRepository;
import com.example.aichinese.repository.QuizAttemptRepository;
import com.example.aichinese.repository.VideoProgressRepository;
import com.example.aichinese.service.QuizScoring;
import com.example.aichinese.service.classes.ClassContentSupport.ActivityKey;

import lombok.RequiredArgsConstructor;

/**
 * Progress in class lessons. A lesson's steps are its published activities and quizzes: a step is done when the
 * activity is finished or the quiz has a submitted attempt, and a lesson is completed when every step is done.
 * Classes give no XP.
 */
@Service
@RequiredArgsConstructor
public class ClassProgressService {

    private final ClassContentSupport content;
    private final ClassActivityCompletionRepository completionRepository;
    private final QuizAttemptRepository quizAttemptRepository;
    private final VideoProgressRepository videoProgressRepository;
    private final LessonProgressRepository lessonProgressRepository;

    /**
     * One lesson's progress for one student: its steps are its live {@code activities} and {@code quizzes}.
     *
     * @param completedActivityKeys activities of this lesson that the student finished
     * @param submittedByQuiz the student's submitted attempts grouped by quiz, newest first in each group
     * @param videoProgress the student's progress on {@code video}; null until they start it
     */
    public record LessonState(
            List<LessonActivity> activities,
            List<Quiz> quizzes,
            Set<ActivityKey> completedActivityKeys,
            Map<Long, List<QuizAttempt>> submittedByQuiz,
            Set<Long> openQuizIds,
            RecordedLessonVideo video,
            VideoProgress videoProgress) {

        public int activitiesDone() {
            return (int) activities.stream().filter(this::finished).count();
        }

        public List<QuizAttempt> attemptsFor(Quiz quiz) {
            return submittedByQuiz.getOrDefault(quiz.getId(), List.of());
        }

        /** The quiz's submitted attempt with the best score, the newest of equal ones; empty before the first. */
        public Optional<QuizAttempt> bestAttempt(Quiz quiz) {
            // Newest first: an older attempt replaces the best only with a higher score.
            return attemptsFor(quiz).stream()
                    .reduce((best, older) -> attemptPercent(older) > attemptPercent(best) ? older : best);
        }

        public int stepsTotal() {
            return activities.size() + quizzes.size();
        }

        public int stepsDone() {
            return activitiesDone() + (int) quizzes.stream().filter(quiz -> !attemptsFor(quiz).isEmpty()).count();
        }

        public boolean completed() {
            return stepsTotal() > 0 && stepsDone() >= stepsTotal();
        }

        /** An activity finished, a live quiz started, or the video begun (which is not a step). */
        public boolean started() {
            return videoProgress != null || !openQuizIds.isEmpty() || stepsDone() > 0;
        }

        public boolean videoWatched() {
            return videoProgress != null && videoProgress.isCompleted();
        }

        /** NOT_STARTED, IN_PROGRESS or COMPLETED. */
        public String status() {
            if (completed()) {
                return "COMPLETED";
            }
            return started() ? "IN_PROGRESS" : "NOT_STARTED";
        }

        /** Whether the student finished the activity (one of the lesson's). */
        public boolean finished(LessonActivity activity) {
            return completedActivityKeys.contains(ActivityKey.of(activity));
        }
    }

    @Transactional(readOnly = true)
    public LessonState lessonState(StudentProfile student, Lesson lesson) {
        return lessonStates(student, List.of(lesson)).get(lesson.getId());
    }

    /** Lesson states for one student, with queries batched across the lessons. */
    @Transactional(readOnly = true)
    public Map<Long, LessonState> lessonStates(StudentProfile student, Collection<Lesson> lessons) {
        if (lessons.isEmpty()) {
            return Map.of();
        }
        Long studentId = student.getId();
        List<Long> lessonIds = lessons.stream().map(Lesson::getId).toList();
        Map<Long, List<LessonActivity>> activities = content.activitiesByLesson(lessonIds);
        Map<Long, List<Quiz>> quizzes = content.quizzesByLesson(lessonIds);
        Map<Long, RecordedLessonVideo> videos = content.videoByLesson(lessonIds);
        Map<Long, Set<ActivityKey>> completions = completedActivityKeys(studentId, lessonIds);
        Map<Long, List<Quiz>> liveQuizzesByLesson = new HashMap<>();
        Map<Long, Long> lessonIdByQuizId = new HashMap<>();
        quizzes.forEach((lessonId, lessonQuizzes) -> {
            List<Quiz> live = lessonQuizzes.stream().filter(ClassContentSupport::isLive).toList();
            liveQuizzesByLesson.put(lessonId, live);
            for (Quiz quiz : live) {
                lessonIdByQuizId.put(quiz.getId(), lessonId);
            }
        });
        Map<Long, Map<Long, List<QuizAttempt>>> attempts = lessonIdByQuizId.isEmpty() ? Map.of()
                : quizAttemptRepository
                        .findByStudentIdAndQuizIdInAndSubmittedTrueOrderByCompletedAtDescIdDesc(
                                studentId, lessonIdByQuizId.keySet())
                        .stream()
                        .collect(Collectors.groupingBy(
                                attempt -> lessonIdByQuizId.get(attempt.getQuiz().getId()),
                                Collectors.groupingBy(attempt -> attempt.getQuiz().getId())));
        Map<Long, Set<Long>> openByLesson = lessonIdByQuizId.isEmpty() ? Map.of()
                : quizAttemptRepository.findOpenQuizIds(studentId, lessonIdByQuizId.keySet()).stream()
                        .collect(Collectors.groupingBy(lessonIdByQuizId::get, Collectors.toSet()));
        Map<Long, VideoProgress> videoProgress = videoProgressByVideo(studentId, videos.values());
        Map<Long, LessonState> states = new HashMap<>();
        for (Long lessonId : lessonIds) {
            RecordedLessonVideo video = videos.get(lessonId);
            states.put(lessonId, new LessonState(
                    activities.getOrDefault(lessonId, List.of()).stream().filter(ClassContentSupport::isLive).toList(),
                    liveQuizzesByLesson.getOrDefault(lessonId, List.of()),
                    completions.getOrDefault(lessonId, Set.of()),
                    attempts.getOrDefault(lessonId, Map.of()),
                    openByLesson.getOrDefault(lessonId, Set.of()),
                    video,
                    video == null ? null : videoProgress.get(video.getId())));
        }
        return states;
    }

    /** The activities the student finished, grouped by lesson. */
    private Map<Long, Set<ActivityKey>> completedActivityKeys(Long studentId, List<Long> lessonIds) {
        return completionRepository.findByStudentIdAndLessonIdIn(studentId, lessonIds).stream()
                .collect(Collectors.groupingBy(completion -> completion.getLesson().getId(),
                        Collectors.mapping(completion -> new ActivityKey(completion.getActivityType(), completion.getActivityId()),
                                Collectors.toSet())));
    }

    /** The student's progress on each of the videos they started, by video id. */
    private Map<Long, VideoProgress> videoProgressByVideo(Long studentId, Collection<RecordedLessonVideo> videos) {
        List<Long> videoIds = videos.stream().map(RecordedLessonVideo::getId).toList();
        if (videoIds.isEmpty()) {
            return Map.of();
        }
        return videoProgressRepository.findByStudentIdAndRecordedVideoIdIn(studentId, videoIds).stream()
                .collect(Collectors.toMap(watched -> watched.getRecordedVideo().getId(), watched -> watched));
    }

    /**
     * Keeps the stored lesson progress row in step with the derived state (other features read it) and returns that
     * state.
     */
    @Transactional
    public LessonState recordProgress(StudentProfile student, Lesson lesson) {
        LessonProgress progress = lessonProgressRepository.findByStudentIdAndLessonId(student.getId(), lesson.getId())
                .orElseGet(() -> {
                    LessonProgress created = new LessonProgress();
                    created.setStudent(student);
                    created.setLesson(lesson);
                    return created;
                });
        LessonState state = lessonState(student, lesson);
        LocalDateTime now = LocalDateTime.now();
        boolean completed = state.completed();
        if (completed != progress.isCompleted()) {
            // Revisiting a completed lesson keeps the moment it was completed.
            progress.setCompletedAt(completed ? now : null);
            progress.setCompleted(completed);
        }
        progress.setLastAccessedAt(now);
        lessonProgressRepository.save(progress);
        return state;
    }

    /** The percentage of a submitted quiz attempt. */
    static int attemptPercent(QuizAttempt attempt) {
        return QuizScoring.percentage(attempt.getScore(), attempt.getMaxScore());
    }
}
