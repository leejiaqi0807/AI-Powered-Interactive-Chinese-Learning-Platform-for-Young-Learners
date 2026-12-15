package com.example.aichinese.service.classes;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.classes.LessonResponses.ActivityStep;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.LessonProgress;
import com.example.aichinese.entity.QuizAttempt;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.repository.ClassActivityCompletionRepository;
import com.example.aichinese.repository.LessonProgressRepository;
import com.example.aichinese.repository.QuizAttemptRepository;
import com.example.aichinese.repository.QuizAttemptRepository.QuizRow;
import com.example.aichinese.repository.VideoProgressRepository;
import com.example.aichinese.repository.VideoProgressRepository.LessonVideo;
import com.example.aichinese.service.QuizScoring;

import lombok.Getter;
import lombok.RequiredArgsConstructor;

/**
 * Progress in class lessons. A lesson's steps are its published activities and quizzes: a step is done when the
 * activity is finished or the quiz has a submitted attempt, and a lesson is completed when every step is done.
 * Classes give no XP.
 */
@Service
@RequiredArgsConstructor
public class ClassProgressService {

    private final ClassActivityCompletionRepository completionRepository;
    private final QuizAttemptRepository quizAttemptRepository;
    private final VideoProgressRepository videoProgressRepository;
    private final LessonProgressRepository lessonProgressRepository;

    /** Only the counts and best attempt need to survive the ordered result set. */
    @Getter
    static class QuizProgress {
        private int submitted;
        private boolean open;
        private Long bestAttemptId;
        private Integer bestPercent;

        private void include(QuizRow row) {
            if (row.attemptId() == null) {
                return;
            }
            if (!row.submitted()) {
                open = true;
                return;
            }
            submitted++;
            int percent = QuizScoring.percentage(row.score(), row.maxScore());
            if (bestPercent == null || percent > bestPercent) {
                bestPercent = percent;
                bestAttemptId = row.attemptId();
            }
        }
    }

    /** Live activities and quizzes in display order. A video can start a lesson but never counts as a step. */
    record LessonState(
            List<ActivityStep> activities,
            Map<Long, QuizProgress> quizzes,
            LessonVideo lessonVideo) {

        public int activitiesDone() {
            return (int) activities.stream().filter(ActivityStep::done).count();
        }

        public int stepsTotal() {
            return activities.size() + quizzes.size();
        }

        public int stepsDone() {
            return activitiesDone() + (int) quizzes.values().stream().filter(quiz -> quiz.submitted > 0).count();
        }

        public boolean completed() {
            return stepsTotal() > 0 && stepsDone() >= stepsTotal();
        }

        /** An activity finished, a live quiz started, or the video begun (which is not a step). */
        public boolean started() {
            return (lessonVideo != null && lessonVideo.completed() != null)
                    || quizzes.values().stream().anyMatch(QuizProgress::isOpen) || stepsDone() > 0;
        }

        public RecordedLessonVideo video() {
            return lessonVideo == null ? null : lessonVideo.video();
        }

        public boolean videoWatched() {
            return lessonVideo != null && Boolean.TRUE.equals(lessonVideo.completed());
        }

        /** NOT_STARTED, IN_PROGRESS or COMPLETED. */
        public String status() {
            if (completed()) {
                return "COMPLETED";
            }
            return started() ? "IN_PROGRESS" : "NOT_STARTED";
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
        Map<Long, List<ActivityStep>> activities = new HashMap<>();
        for (var row : completionRepository.findLiveActivities(studentId, lessonIds)) {
            List<ActivityStep> steps = activities.computeIfAbsent(row.lessonId(), ignored -> new ArrayList<>());
            steps.add(new ActivityStep(row.type(), row.id(), row.title(), steps.size() + 1, row.completionId() != null));
        }
        Map<Long, Map<Long, QuizProgress>> quizzes = new HashMap<>();
        for (QuizRow row : quizAttemptRepository.findLessonQuizzes(studentId, lessonIds)) {
            quizzes.computeIfAbsent(row.lessonId(), ignored -> new LinkedHashMap<>())
                    .computeIfAbsent(row.quizId(), ignored -> new QuizProgress()).include(row);
        }
        Map<Long, LessonVideo> videos = new HashMap<>();
        for (LessonVideo row : videoProgressRepository.findLessonVideos(studentId, lessonIds)) {
            videos.putIfAbsent(row.video().getLesson().getId(), row);
        }
        Map<Long, LessonState> states = new HashMap<>();
        for (Long lessonId : lessonIds) {
            states.put(lessonId, new LessonState(
                    activities.getOrDefault(lessonId, List.of()),
                    quizzes.getOrDefault(lessonId, Map.of()),
                    videos.get(lessonId)));
        }
        return states;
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
