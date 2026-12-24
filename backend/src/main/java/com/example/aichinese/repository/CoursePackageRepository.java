package com.example.aichinese.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.lang.NonNull;

import com.example.aichinese.dto.admin.AdminDashboardResponse;
import com.example.aichinese.dto.classes.ClassResponses;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.repository.projection.StatusCountProjection;

import jakarta.persistence.LockModeType;

public interface CoursePackageRepository extends JpaRepository<CoursePackage, Long> {

    String JOIN_LESSONS = """
             join LearningModule unit on unit.coursePackage = p
             join Lesson lesson on lesson.module = unit
            """;
    String PUBLISHED_ONLY = """
             where p.contentStatus = com.example.aichinese.entity.enums.ContentStatus.PUBLISHED
               and lesson.contentStatus = com.example.aichinese.entity.enums.ContentStatus.PUBLISHED
               and lesson.revisionOf is null
            """;
    String CATALOGUE_BASE = " from CoursePackage p " + JOIN_LESSONS + PUBLISHED_ONLY;
    String WITH_TOPICS = " from CoursePackage p left join p.category topic " + JOIN_LESSONS;
    String CATALOGUE_ROWS = WITH_TOPICS + PUBLISHED_ONLY;
    String EXCLUDE_ENROLLED = """
               and (:studentId is null or not exists (
                   select 1 from ClassEnrolment enrolment
                   where enrolment.coursePackage = p and enrolment.student.id = :studentId
               ))
            """;
    /** Keeps the lessons the learner has not completed. A class with none left is finished, also after leaving it. */
    String LESSON_TO_DO = """
               and not exists (
                   select 1 from LessonProgress progress
                   where progress.lesson = lesson and progress.student.id = :studentId and progress.completed = true
               )
            """;
    String CLASS_CARDS = """
            select new com.example.aichinese.dto.classes.ClassResponses$ClassCard(
                p.id, p.title, p.description, topic.name, p.openBestAfterUnit, cast(count(lesson.id) as integer),
                case when count(video.durationSeconds) = count(lesson.id) then sum(video.durationSeconds) else null end)
            """ + WITH_TOPICS + """
             left join RecordedLessonVideo video on video.lesson = lesson and video.active = true
            """ + PUBLISHED_ONLY;
    String GROUP_BY_CLASS = " group by p.id, topic.name";
    String COUNT_CATALOGUE = "select count(distinct p.id)" + CATALOGUE_BASE + EXCLUDE_ENROLLED;

    @Override
    @EntityGraph(attributePaths = "category")
    @NonNull
    Optional<CoursePackage> findById(@NonNull Long id);

    /**
     * The class, write-locked until the transaction ends: every authoring write on a class, its units and its lessons
     * takes this lock first, so two admins' writes on one class run one after the other.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select p from CoursePackage p where p.id = :id")
    Optional<CoursePackage> findLockedById(@Param("id") Long id);

    /** Joining and leaving may overlap for different learners, but must see a pending archive before deciding. */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select p from CoursePackage p where p.id = :id")
    Optional<CoursePackage> findForEnrolment(@Param("id") Long id);

    /**
     * Learner writes take the student lock, then a shared lock on the same class row as authoring. Resolve its
     * id in a subquery so a wait for publication never leaves pre-publication state in the persistence context.
     */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select p from CoursePackage p where p.id = (select l.module.coursePackage.id from Lesson l where l.id = :lessonId)")
    Optional<CoursePackage> lockForLesson(@Param("lessonId") Long lessonId);

    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select p from CoursePackage p where p.id = (select q.lesson.module.coursePackage.id from Quiz q where q.id = :quizId)")
    Optional<CoursePackage> lockForQuiz(@Param("quizId") Long quizId);

    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("""
            select p from CoursePackage p where p.id = (
                select a.quiz.lesson.module.coursePackage.id from QuizAttempt a
                where a.id = :attemptId and a.student.id = :studentId
            )
            """)
    Optional<CoursePackage> lockForAttempt(@Param("attemptId") Long attemptId, @Param("studentId") Long studentId);

    /** Group each table before combining their counts. Working copies are not separate lessons. */
    @Query("""
            select p.contentStatus as status, count(p) as count from CoursePackage p group by p.contentStatus
            union all
            select l.contentStatus as status, count(l) as count from Lesson l
            where l.revisionOf is null group by l.contentStatus
            """)
    List<StatusCountProjection> classAndLessonCounts();

    /** Published classes with a published lesson. When a learner is supplied, omit classes they already joined. */
    @Query(value = CLASS_CARDS + EXCLUDE_ENROLLED + GROUP_BY_CLASS + " order by p.createdAt desc, p.id desc",
            countQuery = COUNT_CATALOGUE)
    Page<ClassResponses.ClassCard> findCatalogue(@Param("studentId") Long studentId, Pageable pageable);

    record PlanClass(Long id, String title, String description, String topicName, Integer bestAfterUnit, boolean joined) {
    }

    /**
     * The classes a new plan can use: like a finished unit, a class with every lesson done has no place in it, whether
     * the learner is still in it or not. Preserve catalogue order for equally ranked classes. The plan needs membership
     * instead of a lesson count.
     */
    @Query("""
            select p.id, p.title, p.description, topic.name, p.openBestAfterUnit,
                   exists (select 1 from ClassEnrolment e where e.coursePackage = p and e.student.id = :studentId)
            """ + CATALOGUE_ROWS + LESSON_TO_DO + GROUP_BY_CLASS + " order by p.createdAt desc, p.id desc")
    List<PlanClass> findPlanClasses(@Param("studentId") Long studentId);

    /** A class of the plan the learner is not in, with the lessons they completed before they left it. */
    record OptionalClass(Long id, String title, Integer bestAfterUnit, int lessonCount, int completedLessons) {

        public boolean finished() {
            return completedLessons >= lessonCount;
        }
    }

    @Query("""
            select p.id, p.title, p.openBestAfterUnit, cast(count(lesson.id) as integer), cast(count(progress.id) as integer)
            from CoursePackage p
            """ + JOIN_LESSONS + """
             left join LessonProgress progress on progress.lesson = lesson and progress.student.id = :studentId
                 and progress.completed = true
            """ + PUBLISHED_ONLY + " and p.id in :ids group by p.id")
    List<OptionalClass> findOptionalClasses(@Param("studentId") Long studentId, @Param("ids") Collection<Long> ids);

    @Query(COUNT_CATALOGUE)
    long countCatalogue(@Param("studentId") Long studentId);

    @Query("select exists (select 1" + CATALOGUE_BASE + " and p.id = :classId)")
    boolean existsInCatalogue(@Param("classId") Long classId);

    /** Page the class ids first so the dashboard only aggregates lessons of the two drafts it shows. */
    @Query("select p.id from CoursePackage p where p.contentStatus = com.example.aichinese.entity.enums.ContentStatus.DRAFT"
            + " order by p.createdAt desc, p.id desc")
    Page<Long> findNewestDraftIds(Pageable pageable);

    @Query("""
            select new com.example.aichinese.dto.admin.AdminDashboardResponse$ClassDraft(
                p.id, p.title,
                cast(count(lesson.id) filter (where lesson.contentStatus <> com.example.aichinese.entity.enums.ContentStatus.ARCHIVED) as integer),
                greatest(p.updatedAt, coalesce(max(lesson.updatedAt), p.updatedAt)))
            from CoursePackage p
            left join LearningModule unit on unit.coursePackage = p
            left join Lesson lesson on lesson.module = unit and lesson.revisionOf is null
            where p.id in :classIds
            group by p.id
            order by p.createdAt desc, p.id desc
            """)
    List<AdminDashboardResponse.ClassDraft> summarizeDrafts(@Param("classIds") Collection<Long> classIds);
}
