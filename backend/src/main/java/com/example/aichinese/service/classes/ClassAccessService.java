package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.ClassEnrolment;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.repository.ClassEnrolmentRepository;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.LessonRepository;
import com.example.aichinese.repository.LessonRepository.StudentLesson;

import lombok.RequiredArgsConstructor;

/**
 * What a learner may open: classes in the catalogue (to preview and join) and, once joined, the class lessons. An
 * archived class stays open to the learners who joined it, read-only: its lessons and their results.
 */
@Service
@RequiredArgsConstructor
public class ClassAccessService {

    private static final String CLASS_ARCHIVED_READ_ONLY =
            "This class is archived. You can still open its lessons and your results.";
    private static final String LESSON_UNAVAILABLE = "This lesson is no longer available. Your progress is kept.";

    private final CoursePackageRepository coursePackageRepository;
    private final LessonRepository lessonRepository;
    private final ClassEnrolmentRepository enrolmentRepository;

    /** A published class, or an archived one (only a published class is archived); never a draft. */
    private static boolean isOpenToJoinedStudents(CoursePackage coursePackage) {
        return coursePackage.getContentStatus() == ContentStatus.PUBLISHED
                || coursePackage.getContentStatus() == ContentStatus.ARCHIVED;
    }

    EnrolmentState lockForJoin(StudentProfile student, Long classId) {
        EnrolmentState membership = lockEnrolment(student, classId);
        if (membership.existing() == null && !coursePackageRepository.existsInCatalogue(classId)) {
            throw new ResponseStatusException(NOT_FOUND, ClassContentSupport.CLASS_NOT_FOUND);
        }
        return membership;
    }

    /**
     * The caller holds the learner lock. The shared class lock keeps publication state stable through a join or leave.
     */
    EnrolmentState lockEnrolment(StudentProfile student, Long classId) {
        CoursePackage coursePackage = coursePackageRepository.findForEnrolment(classId)
                .filter(ClassAccessService::isOpenToJoinedStudents)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, ClassContentSupport.CLASS_NOT_FOUND));
        ClassEnrolment existing = enrolment(student, coursePackage);
        if (existing == null && coursePackage.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(NOT_FOUND, ClassContentSupport.CLASS_NOT_FOUND);
        }
        return new EnrolmentState(coursePackage, existing);
    }

    ClassEnrolment enrolment(StudentProfile student, CoursePackage coursePackage) {
        return isOpenToJoinedStudents(coursePackage)
                ? enrolmentRepository.findByStudentIdAndCoursePackageId(student.getId(), coursePackage.getId()).orElse(null)
                : null;
    }

    /**
     * A lesson of a class the learner joined, published or archived (an archived lesson shows that it is no longer
     * available). Drafts and working copies are never returned.
     */
    @Transactional(readOnly = true)
    public StudentLesson requireStudentLesson(StudentProfile student, Long lessonId) {
        StudentLesson found = lessonRepository.findStudentLesson(student.getId(), lessonId)
                .filter(row -> isVisibleToJoinedStudents(row.lesson()))
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, ClassContentSupport.LESSON_NOT_FOUND));
        if (found.joined()) {
            return found;
        }
        if (ClassContentSupport.isLessonLive(found.lesson()) && found.coursePackage().getContentStatus() == ContentStatus.PUBLISHED) {
            throw new ResponseStatusException(CONFLICT, "Join this class to open its lessons.");
        }
        throw new ResponseStatusException(NOT_FOUND, ClassContentSupport.LESSON_NOT_FOUND);
    }

    /**
     * A lesson the learners of its class see: published, or archived after it was published (shown as no longer
     * available). Never a draft or a working copy.
     */
    static boolean isVisibleToJoinedStudents(Lesson lesson) {
        return lesson.getRevisionOf() == null && (lesson.getContentStatus() == ContentStatus.PUBLISHED
                || (lesson.getContentStatus() == ContentStatus.ARCHIVED
                        && lesson.getStatusBeforeArchive() == ContentStatus.PUBLISHED));
    }

    /**
     * A lesson the learner may work in now: its class joined and not archived (an archived class is read-only), the
     * lesson published. A lesson archived meanwhile is one they know, so the refusal says what happened to it.
     */
    @Transactional(readOnly = true)
    public StudentLesson requireOpenLesson(StudentProfile student, Long lessonId) {
        StudentLesson found = requireStudentLesson(student, lessonId);
        if (!ClassContentSupport.isLessonLive(found.lesson())) {
            throw new ResponseStatusException(CONFLICT, LESSON_UNAVAILABLE);
        }
        if (found.coursePackage().getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(CONFLICT, CLASS_ARCHIVED_READ_ONLY);
        }
        return found;
    }

    record EnrolmentState(CoursePackage coursePackage, ClassEnrolment existing) {
    }

    StudentLesson lockOpenLesson(StudentProfile student, Long lessonId) {
        coursePackageRepository.lockForLesson(lessonId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, ClassContentSupport.LESSON_NOT_FOUND));
        return requireOpenLesson(student, lessonId);
    }
}
