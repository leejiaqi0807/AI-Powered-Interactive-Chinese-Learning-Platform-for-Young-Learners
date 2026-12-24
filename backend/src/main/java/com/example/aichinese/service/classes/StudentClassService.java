package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.classes.ClassResponses;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.entity.ClassEnrolment;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.VideoProgress;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.repository.ClassEnrolmentRepository;
import com.example.aichinese.repository.LearningPlanStepRepository;
import com.example.aichinese.repository.LessonRepository.StudentLesson;
import com.example.aichinese.repository.QuizAttemptRepository.QuizState;
import com.example.aichinese.repository.VideoProgressRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.FileStorageService;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.RewardRules;
import com.example.aichinese.service.StoredFileDownload;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.learn.LearnerNotifications;

import lombok.RequiredArgsConstructor;

/**
 * The learner's classes: My classes, Find classes, joining and leaving, the class page (lessons with progress) and the
 * lesson page (video, key phrases, activities, quiz). Learners only open lessons of classes they joined; an archived
 * class is read-only.
 */
@Service
@RequiredArgsConstructor
public class StudentClassService {

    private static final String VIDEO_NOT_FOUND = "Recorded video was not found.";

    private final ClassAccessService access;
    private final StudentLearningAccessService studentAccess;
    private final ClassContentSupport content;
    private final ClassProgressService progress;
    private final ClassCatalogueService catalogue;
    private final ClassEnrolmentRepository enrolmentRepository;
    private final LearningPlanStepRepository planSteps;
    private final VideoProgressRepository videoProgressRepository;
    private final FileStorageService fileStorageService;
    private final OperationReceipts receipts;
    private final LearnerNotifications learnerNotifications;

    // My classes and Find classes

    @Transactional(readOnly = true)
    public ClassResponses.MyClasses myClasses(SecurityUserDetails currentUser) {
        StudentProfile student = studentAccess.requireStudent(currentUser);
        List<CoursePackage> joined = enrolmentRepository.findVisibleClasses(student.getId());
        return new ClassResponses.MyClasses(joinedCards(student, joined), catalogue.countFor(student.getId()));
    }

    private static boolean hasResults(ClassProgressService.LessonState state) {
        return state.quiz() != null && state.quiz().submitted();
    }

    /** Progress for the joined classes on the learner's plan. */
    @Transactional(readOnly = true)
    public List<ClassResponses.MyClassCard> joinedCards(StudentProfile student, Set<Long> classIds) {
        if (classIds.isEmpty()) {
            return List.of();
        }
        return joinedCards(student, enrolmentRepository.findVisibleClasses(student.getId(), classIds));
    }

    private List<ClassResponses.MyClassCard> joinedCards(StudentProfile student, List<CoursePackage> joined) {
        Map<Long, ClassProgress> progressByClass = classesProgress(student, joined);
        return joined.stream().map(course -> {
            ClassProgress state = progressByClass.get(course.getId());
            boolean archived = course.getContentStatus() == ContentStatus.ARCHIVED;
            return new ClassResponses.MyClassCard(state.summary(), state.completed(), state.percent(),
                    state.rows(), archived ? null : state.nextStep(), archived,
                    course.getArchivedAt());
        }).toList();
    }

    @Transactional(readOnly = true)
    public PageResponse<ClassResponses.ClassCard> findClasses(SecurityUserDetails currentUser, int page, int size) {
        StudentProfile student = studentAccess.requireStudent(currentUser);
        return catalogue.search(student.getId(), page, size);
    }

    @Transactional(readOnly = true)
    public ClassResponses.CatalogueMembership catalogueMembership(SecurityUserDetails currentUser) {
        Long studentId = studentAccess.requireStudent(currentUser).getId();
        return new ClassResponses.CatalogueMembership(enrolmentRepository.countVisibleClasses(studentId),
                planSteps.findActiveClassIds(studentId));
    }

    /**
     * Joins a class from the catalogue (free). Joining twice is harmless, and joining again after leaving brings the
     * learner's progress back (it is kept by lesson). A class that left the catalogue (archived, or with no lesson left
     * to learn) stays visible only to learners who already joined it.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public ClassResponses.Enrolment join(SecurityUserDetails currentUser, Long classId, UUID requestId) {
        StudentProfile student = studentAccess.requireLockedStudent(currentUser);
        ClassAccessService.EnrolmentState membership = access.lockForJoin(student, classId);
        if (membership.existing() != null) {
            return enrolmentView(membership.existing());
        }
        // The learner lock excludes another join or leave here. If we have a receipt but no membership,
        // this is a delayed retry of a join the learner has since undone.
        return receipts.runWithReference(requestId, student.getUser().getId(), List.of("class-join", classId),
                Long.class, () -> {
                    ClassEnrolment enrolment = new ClassEnrolment();
                    enrolment.setStudent(student);
                    enrolment.setCoursePackage(membership.coursePackage());
                    enrolment.setJoinedAt(LocalDateTime.now());
                    enrolment.setJoinRequestId(requestId);
                    return enrolmentView(enrolmentRepository.save(enrolment));
                }, ClassResponses.Enrolment::id, ignored -> {
                    throw new ResponseStatusException(CONFLICT, "You already left this class. Join again to return.");
                });
    }

    private static ClassResponses.Enrolment enrolmentView(ClassEnrolment enrolment) {
        return new ClassResponses.Enrolment(enrolment.getId(), enrolment.getJoinRequestId());
    }

    /**
     * Leaves a class (also the Undo of joining it). The learner's lesson progress, activity completions and quiz attempts
     * are kept: joining again shows them again. Leaving a class that is not joined is harmless. An archived class cannot
     * be left: nobody can join it again, and its learners keep its lessons and results.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void leave(SecurityUserDetails currentUser, Long classId, Long expectedEnrolmentId) {
        StudentProfile student = studentAccess.requireLockedStudent(currentUser);
        ClassAccessService.EnrolmentState membership = access.lockEnrolment(student, classId);
        if (membership.existing() == null) {
            return;
        }
        if (membership.coursePackage().getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(CONFLICT,
                    "An archived class can't be left. You can still open its lessons and your results.");
        }
        if (expectedEnrolmentId != null && !expectedEnrolmentId.equals(membership.existing().getId())) {
            throw new ResponseStatusException(CONFLICT, "You joined this class again. Your new membership is unchanged.");
        }
        enrolmentRepository.delete(membership.existing());
        learnerNotifications.classLeft(student.getUser(), classId);
    }

    // Class page

    @Transactional(readOnly = true)
    public ClassResponses.StudentClass classPage(SecurityUserDetails currentUser, Long classId) {
        StudentProfile student = studentAccess.requireStudent(currentUser);
        CoursePackage coursePackage = content.requireClass(classId);
        boolean archived = coursePackage.getContentStatus() == ContentStatus.ARCHIVED;
        ClassEnrolment enrolment = access.enrolment(student, coursePackage);
        if (enrolment == null) {
            ClassResponses.ClassPreview preview = catalogue.preview(coursePackage);
            return new ClassResponses.StudentClass(null, archived, coursePackage.getArchivedAt(), preview.summary(),
                    preview.units(), 0, null, List.of());
        }
        ClassProgress classProgress = classesProgress(student, List.of(coursePackage)).get(coursePackage.getId());
        return new ClassResponses.StudentClass(
                enrolmentView(enrolment),
                archived,
                coursePackage.getArchivedAt(),
                classProgress.summary(),
                List.of(),
                classProgress.completed(),
                archived ? null : classProgress.nextStep(),
                classProgress.units());
    }

    /** The learner's progress in one class: units with lesson rows, the open lessons ({@code rows}) and the next step. */
    private record ClassProgress(
            ClassResponses.ClassCard summary,
            List<ClassResponses.UnitProgress> units,
            List<ClassResponses.LessonProgressRow> rows,
            int completed,
            ClassResponses.NextStep nextStep) {

        int lessonCount() {
            return rows.size();
        }

        int percent() {
            return RewardRules.progressPercent(completed, lessonCount());
        }
    }

    /** Loads lesson progress across all of the learner's requested classes together. */
    private Map<Long, ClassProgress> classesProgress(StudentProfile student, List<CoursePackage> classes) {
        Map<Long, List<LearningModule>> unitsByClass = content.unitsByClass(classes);
        Map<Long, List<Lesson>> lessonsByUnit = content.lessonsByUnit(
                unitsByClass.values().stream().flatMap(List::stream).toList());
        List<Lesson> candidates = ClassContentSupport.allLessons(lessonsByUnit).stream()
                .filter(ClassAccessService::isVisibleToJoinedStudents)
                .toList();
        Map<Long, ClassProgressService.LessonState> states = progress.lessonStates(student, candidates);
        Map<Long, ClassProgress> result = new HashMap<>();
        for (CoursePackage course : classes) {
            result.put(course.getId(), classProgress(course, unitsByClass.getOrDefault(course.getId(), List.of()),
                    lessonsByUnit, states));
        }
        return result;
    }

    private static ClassProgress classProgress(
            CoursePackage course,
            List<LearningModule> units,
            Map<Long, List<Lesson>> lessonsByUnit,
            Map<Long, ClassProgressService.LessonState> states) {
        List<ClassResponses.UnitProgress> unitViews = new ArrayList<>();
        List<ClassResponses.LessonProgressRow> rows = new ArrayList<>();
        int completed = 0;
        ClassResponses.NextStep nextStep = null;
        for (LearningModule unit : units) {
            List<ClassResponses.LessonProgressRow> unitRows = new ArrayList<>();
            int unitCompleted = 0;
            int unitLessonCount = 0;
            for (Lesson lesson : lessonsByUnit.getOrDefault(unit.getId(), List.of())) {
                ClassProgressService.LessonState state = states.get(lesson.getId());
                if (!ClassContentSupport.isLessonLive(lesson)) {
                    // A lesson no longer available stays in its unit, unnumbered, once the learner started it.
                    if (state != null && state.started()) {
                        unitRows.add(new ClassResponses.LessonProgressRow(
                                lesson.getId(), lesson.getTitle(), state.status(), false, hasResults(state)));
                    }
                    continue;
                }
                unitLessonCount++;
                ClassResponses.LessonProgressRow row = new ClassResponses.LessonProgressRow(
                        lesson.getId(), lesson.getTitle(), state.status(), true, hasResults(state));
                unitRows.add(row);
                rows.add(row);
                if (state.completed()) {
                    unitCompleted++;
                } else if (nextStep == null) {
                    nextStep = new ClassResponses.NextStep(
                            lesson.getId(), lesson.getTitle(), rows.size(), state.stepsDone(), state.stepsTotal());
                }
            }
            if (!unitRows.isEmpty()) {
                unitViews.add(new ClassResponses.UnitProgress(
                        unit.getId(), units.indexOf(unit) + 1, unit.getTitle(), unitLessonCount, unitCompleted, unitRows));
            }
            completed += unitCompleted;
        }
        var ids = rows.stream().map(ClassResponses.LessonProgressRow::id).toList();
        var card = ClassCatalogueService.card(course, ids, id -> states.get(id).video());
        return new ClassProgress(card, unitViews, rows, completed, nextStep);
    }

    // Lesson page

    @Transactional(readOnly = true)
    public LessonResponses.StudentLesson lesson(SecurityUserDetails currentUser, Long lessonId) {
        StudentProfile student = studentAccess.requireStudent(currentUser);
        StudentLesson found = access.requireStudentLesson(student, lessonId);
        return lessonView(student, found.coursePackage(), found.lesson());
    }

    /** Marks the lesson video as watched (it is not a lesson step, but it counts as starting the lesson). */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void markVideoWatched(SecurityUserDetails currentUser, Long lessonId, Long expectedVideoId) {
        StudentProfile student = studentAccess.requireLockedStudent(currentUser);
        StudentLesson found = access.lockOpenLesson(student, lessonId);
        RecordedLessonVideo video = content.video(lessonId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, VIDEO_NOT_FOUND));
        if (!video.getId().equals(expectedVideoId)) {
            throw new ResponseStatusException(CONFLICT, "Reload the lesson to confirm the current video.");
        }
        VideoProgress watched = videoProgressRepository.findByStudentIdAndRecordedVideoId(student.getId(), video.getId())
                .orElseGet(() -> {
                    VideoProgress created = new VideoProgress();
                    created.setStudent(student);
                    created.setRecordedVideo(video);
                    return created;
                });
        watched.setCompleted(true);
        videoProgressRepository.save(watched);
        progress.recordProgress(student, found.lesson());
    }

    @Transactional(readOnly = true)
    public StoredFileDownload streamVideo(SecurityUserDetails currentUser, Long lessonId, Long videoId) {
        StudentProfile student = studentAccess.requireStudent(currentUser);
        access.requireOpenLesson(student, lessonId);
        RecordedLessonVideo video = content.video(lessonId)
                .filter(found -> found.getId().equals(videoId) && found.getUploadedFile() != null)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, VIDEO_NOT_FOUND));
        return fileStorageService.loadRecordedVideo(video.getUploadedFile());
    }

    /**
     * The lesson page. A lesson no longer available (archived) shows only where the learner got to; a lesson of an
     * archived class shows its key phrases, activities and quiz results, and its video without a link to play it.
     */
    private LessonResponses.StudentLesson lessonView(StudentProfile student, CoursePackage coursePackage, Lesson lesson) {
        boolean available = ClassContentSupport.isLessonLive(lesson);
        boolean archived = coursePackage.getContentStatus() == ContentStatus.ARCHIVED;
        ClassProgressService.LessonState state = progress.lessonState(student, lesson);
        if (!available) {
            var history = state.quiz() != null && state.quiz().submitted() ? quizCard(student, state.quiz(), true) : null;
            return new LessonResponses.StudentLesson(coursePackage.getId(), coursePackage.getTitle(), lesson.getTitle(),
                    false, null, List.of(), List.of(), history,
                    state.stepsDone(), state.stepsTotal(), state.status(), archived);
        }
        // In an archived class the video is listed but no longer plays: no link to it.
        RecordedLessonVideo video = state.video();
        LessonResponses.Video videoView = video == null ? null : new LessonResponses.Video(
                video.getId(), video.getTitle(),
                archived ? null : video.getExternalVideoUrl(),
                archived || video.getUploadedFile() == null
                        ? null
                        : "/api/v1/students/classes/lessons/" + lesson.getId() + "/video/" + video.getId() + "/stream",
                video.getDurationSeconds(),
                state.videoWatched());
        return new LessonResponses.StudentLesson(
                coursePackage.getId(),
                coursePackage.getTitle(),
                lesson.getTitle(),
                true,
                videoView,
                content.keyPhraseViews(lesson.getId()),
                state.activities(),
                quizCard(student, state.quiz(), archived),
                state.stepsDone(),
                state.stepsTotal(),
                state.status(),
                archived);
    }

    private LessonResponses.QuizCard quizCard(StudentProfile student, QuizState quiz, boolean archived) {
        if (quiz == null) {
            return null;
        }
        var history = progress.quizHistory(student, quiz);
        return new LessonResponses.QuizCard(
                quiz.quizId(), content.questionCount(quiz.quizId()), history.bestPercent(), history.submitted(),
                history.bestAttemptId(), !archived && quiz.open());
    }
}
