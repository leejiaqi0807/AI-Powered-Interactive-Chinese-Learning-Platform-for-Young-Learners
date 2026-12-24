package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.classes.AdminClassResponses;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.content.LearningCategoryResponse;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.LearningCategory;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.repository.ClassEnrolmentRepository;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.LearningCategoryRepository;
import com.example.aichinese.repository.LearningModuleRepository;
import com.example.aichinese.repository.LessonRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.ContentSafetyService;
import com.example.aichinese.service.OperationReceipts;

import lombok.RequiredArgsConstructor;

/**
 * Manages a class's details, units, lessons and publishing lifecycle. Edits to a published class's details are
 * immediately visible to learners. Any admin may edit a class.
 * Writes run on the class's lock ({@link ClassAuthoringAccess}). The audit log keeps what learners can notice: a new
 * class, its publishing, archiving, restoring and deleting, and edits of a published class; edits of a draft are not
 * audited.
 */
@Service
@RequiredArgsConstructor
public class ClassAuthoringService {

    public static final String ACTION_CLASS_CREATE = "ADMIN_CLASS_CREATE";
    public static final String ACTION_CLASS_PUBLISH = "ADMIN_CLASS_PUBLISH";
    public static final String ACTION_CLASS_ARCHIVE = "ADMIN_CLASS_ARCHIVE";

    /** The shape of a class (Library · UI rules, Classes): 2 units, 4 to 6 lessons. */
    static final int UNITS_PER_CLASS = 2;
    static final int MIN_LESSONS_TO_PUBLISH = 4;
    static final int MAX_LESSONS_TO_PUBLISH = 6;
    static final String UNITS_FULL = "A class has 2 units.";

    private final ClassAuthoringAccess access;
    private final OperationReceipts receipts;
    private final ClassContentSupport content;
    private final LessonRevisionService revisions;
    private final LessonRevisionDiff revisionDiff;
    private final LessonEditorService lessonEditors;
    private final LearningCategoryRepository learningCategoryRepository;
    private final CoursePackageRepository coursePackageRepository;
    private final LearningModuleRepository learningModuleRepository;
    private final LessonRepository lessonRepository;
    private final ClassEnrolmentRepository enrolments;
    private final ContentSafetyService contentSafetyService;

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.ClassPage createClass(SecurityUserDetails currentUser, ClassRequests.ClassDetails request, UUID operationId) {
        User admin = access.requireAdmin(currentUser);
        return receipts.runWithReference(operationId, admin.getId(), List.of("class.create", request), Long.class,
                () -> createDraft(admin, request), AdminClassResponses.ClassPage::id, this::classPage);
    }

    private AdminClassResponses.ClassPage createDraft(User admin, ClassRequests.ClassDetails request) {
        CoursePackage coursePackage = new CoursePackage();
        applyDetails(coursePackage, request, null);
        coursePackage.setContentStatus(ContentStatus.DRAFT);
        CoursePackage saved = coursePackageRepository.save(coursePackage);
        access.audit(admin, ACTION_CLASS_CREATE, saved, "Admin created a class as a draft.");
        return page(saved);
    }

    @Transactional(readOnly = true)
    public AdminClassResponses.ClassPage classPage(Long classId) {
        return page(content.requireClass(classId));
    }

    /**
     * Saves the details; they go live at once, also on a published class, whose edit is audited. An archived class is
     * read-only.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.ClassPage saveDetails(
            SecurityUserDetails currentUser, Long classId, ClassRequests.ClassDetails request,
            String expectedRevision, Instant expectedUpdatedAt) {
        CoursePackage coursePackage = access.lockClass(classId);
        // A save leading into a status change also depends on the units and lessons the admin reviewed.
        ClassAuthoringAccess.requireUnchanged(coursePackage, expectedUpdatedAt);
        ClassAuthoringAccess.requireNotArchived(coursePackage);
        if (applyDetails(coursePackage, request, expectedRevision)) {
            auditIfPublished(currentUser, coursePackage, "ADMIN_CLASS_EDIT",
                    "Admin edited the details of a published class.");
        }
        return savedPage(coursePackage);
    }

    /** Publishes a draft class once it has its shape ({@link #canPublish}): it joins the catalogue. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.ClassPage publish(SecurityUserDetails currentUser, Long classId, Instant expectedUpdatedAt) {
        User admin = access.requireAdmin(currentUser);
        CoursePackage coursePackage = access.lockClass(classId);
        ClassAuthoringAccess.requireUnchanged(coursePackage, expectedUpdatedAt);
        if (coursePackage.getContentStatus() != ContentStatus.DRAFT) {
            throw new ResponseStatusException(CONFLICT, "Only a draft class can be published.");
        }
        List<LearningModule> units = content.units(coursePackage);
        Map<Long, List<Lesson>> lessonsByUnit = content.lessonsByUnit(units);
        if (!canPublish(coursePackage, ClassContentSupport.allLessons(lessonsByUnit))) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "To publish a class, give it 2 units with 4 to 6 published lessons in all, at least one in each unit.");
        }
        coursePackage.setContentStatus(ContentStatus.PUBLISHED);
        access.audit(admin, ACTION_CLASS_PUBLISH, coursePackage, "Admin published a class.");
        coursePackageRepository.flush();
        return page(coursePackage, units, lessonsByUnit);
    }

    /**
     * Archives a published class: it leaves the catalogue and nobody new can join it. Learners who joined keep its
     * lessons and their results (read-only). The class is read-only until it is restored.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.ClassPage archive(SecurityUserDetails currentUser, Long classId, Instant expectedUpdatedAt) {
        User admin = access.requireAdmin(currentUser);
        CoursePackage coursePackage = access.lockClass(classId);
        ClassAuthoringAccess.requireUnchanged(coursePackage, expectedUpdatedAt);
        if (coursePackage.getContentStatus() == ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "Class has already been archived.");
        }
        if (coursePackage.getContentStatus() != ContentStatus.PUBLISHED) {
            throw new ResponseStatusException(CONFLICT, "Only a published class can be archived. Delete a draft class instead.");
        }
        coursePackage.setContentStatus(ContentStatus.ARCHIVED);
        coursePackage.setArchivedAt(LocalDateTime.now());
        access.audit(admin, ACTION_CLASS_ARCHIVE, coursePackage, "Admin archived a class.");
        return savedPage(coursePackage);
    }

    /** Restores an archived class: it was published (only a published class is archived) and is published again. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.ClassPage restore(SecurityUserDetails currentUser, Long classId, Instant expectedUpdatedAt) {
        User admin = access.requireAdmin(currentUser);
        CoursePackage coursePackage = access.lockClass(classId);
        ClassAuthoringAccess.requireUnchanged(coursePackage, expectedUpdatedAt);
        if (coursePackage.getContentStatus() != ContentStatus.ARCHIVED) {
            throw new ResponseStatusException(BAD_REQUEST, "Only an archived class can be restored.");
        }
        coursePackage.setContentStatus(ContentStatus.PUBLISHED);
        coursePackage.setArchivedAt(null);
        access.audit(admin, "ADMIN_CLASS_RESTORE", coursePackage, "Admin restored a class.");
        return savedPage(coursePackage);
    }

    /** Deletes a draft class (never published, so no learner ever saw or joined it) with its units and lessons. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public void deleteClass(SecurityUserDetails currentUser, Long classId, Instant expectedUpdatedAt) {
        User admin = access.requireAdmin(currentUser);
        CoursePackage coursePackage = access.lockClass(classId);
        ClassAuthoringAccess.requireUnchanged(coursePackage, expectedUpdatedAt);
        if (coursePackage.getContentStatus() != ContentStatus.DRAFT) {
            throw new ResponseStatusException(CONFLICT, "Only a draft class can be deleted.");
        }
        List<LearningModule> units = content.units(coursePackage);
        List<Lesson> lessons = ClassContentSupport.allLessons(content.lessonsByUnit(units));
        workingCopies(lessons).forEach(revisions::deleteLessonTree);
        lessons.forEach(revisions::deleteLessonTree);
        learningModuleRepository.deleteAll(units);
        coursePackageRepository.delete(coursePackage);
        access.audit(admin, "ADMIN_CLASS_DELETE", coursePackage, "Admin deleted a draft class.");
    }

    // Units and lessons

    /**
     * Adds a unit at the end of the class, up to its 2 units ({@link #UNITS_PER_CLASS}); a third is refused. On a published
     * class the new unit is audited.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.ClassPage addUnit(
            SecurityUserDetails currentUser, Long classId, ClassRequests.UnitTitle request, UUID operationId) {
        return receipts.runWithReference(operationId, currentUser.getUserId(), List.of("unit.add", classId, request),
                Long.class, () -> createUnit(currentUser, access.lockClass(classId), request),
                AdminClassResponses.ClassPage::id, this::classPage);
    }

    private AdminClassResponses.ClassPage createUnit(SecurityUserDetails currentUser, CoursePackage coursePackage, ClassRequests.UnitTitle request) {
        ClassAuthoringAccess.requireNotArchived(coursePackage);
        var positions = learningModuleRepository.unitPositions(coursePackage.getId());
        if (positions.count() >= UNITS_PER_CLASS) {
            throw new ResponseStatusException(CONFLICT, UNITS_FULL);
        }
        LearningModule unit = new LearningModule();
        unit.setTitle(contentSafetyService.requireSafeText(request.title(), 200, "Unit title is required."));
        unit.setCoursePackage(coursePackage);
        unit.setSortOrder(positions.next());
        learningModuleRepository.save(unit);
        coursePackage.touch();
        auditIfPublished(currentUser, coursePackage, "ADMIN_CLASS_UNIT_ADD",
                "Admin added the unit \"" + unit.getTitle() + "\" to a published class.");
        return savedPage(coursePackage);
    }

    /** Renames a unit; on a published class learners see the new name at once, and the rename is audited. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.ClassPage renameUnit(
            SecurityUserDetails currentUser, Long unitId, Instant expectedUpdatedAt, ClassRequests.UnitTitle request) {
        ClassAuthoringAccess.LockedUnit locked = access.lockUnit(unitId);
        ClassAuthoringAccess.requireNotArchived(locked.coursePackage());
        String before = locked.unit().getTitle();
        String updated = contentSafetyService.requireSafeText(request.title(), 200, "Unit title is required.");
        if (!Objects.equals(before, updated)) {
            ClassAuthoringAccess.requireUnchanged(locked.unit(), expectedUpdatedAt);
            locked.unit().setTitle(updated);
            locked.coursePackage().touch();
            auditIfPublished(currentUser, locked.coursePackage(), "ADMIN_CLASS_UNIT_RENAME",
                    "Admin renamed the unit \"" + before + "\" of a published class to \"" + updated + "\".");
        }
        return savedPage(locked.coursePackage());
    }

    /** Adds a draft lesson at the end of the unit and returns its editor view within the same write transaction. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor addLesson(
            SecurityUserDetails currentUser, Long unitId, ClassRequests.LessonTitle request, UUID operationId) {
        Long id = receipts.run(operationId, currentUser.getUserId(), List.of("lesson.add", unitId, request), Long.class,
                () -> createLesson(access.lockUnit(unitId), request));
        return lessonEditors.editor(id);
    }

    private Long createLesson(ClassAuthoringAccess.LockedUnit locked, ClassRequests.LessonTitle request) {
        ClassAuthoringAccess.requireNotArchived(locked.coursePackage());
        Lesson lesson = new Lesson();
        lesson.setModule(locked.unit());
        lesson.setTitle(contentSafetyService.requireSafeText(request.title(), 200, "Lesson title is required."));
        lesson.setUnitPosition(content.nextLessonPosition(locked.unit()));
        lesson.setContentStatus(ContentStatus.DRAFT);
        Lesson saved = lessonRepository.save(lesson);
        locked.coursePackage().touch();
        return saved.getId();
    }

    /**
     * Moves a lesson one place earlier in its unit. New lessons go last, so this puts one where it is taught, such as the
     * replacement of a lesson whose quiz can no longer be corrected. On a published class learners see the order at once.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.ClassPage moveLessonEarlier(
            SecurityUserDetails currentUser, Long lessonId, Instant expectedUpdatedAt) {
        ClassAuthoringAccess.LockedLesson locked = access.lockLesson(lessonId);
        CoursePackage coursePackage = locked.coursePackage();
        ClassAuthoringAccess.requireNotArchived(coursePackage);
        ClassAuthoringAccess.requireUnchanged(coursePackage, expectedUpdatedAt);
        List<Lesson> order = lessonsOfUnit(locked.lesson());
        int index = order.indexOf(locked.lesson());
        if (index < 1) {
            throw new ResponseStatusException(BAD_REQUEST, "This lesson is already the first of its unit.");
        }
        Lesson before = order.get(index - 1);
        Collections.swap(order, index - 1, index);
        placeInOrder(order);
        coursePackage.touch();
        auditIfPublished(currentUser, coursePackage, "ADMIN_CLASS_EDIT",
                "Admin moved the lesson \"" + locked.lesson().getTitle() + "\" before \"" + before.getTitle() + "\".");
        return savedPage(coursePackage);
    }

    private List<Lesson> lessonsOfUnit(Lesson lesson) {
        return new ArrayList<>(lessonRepository.findByModuleIdInAndRevisionOfIsNullOrderByUnitPositionAscIdAsc(
                List.of(lesson.getModule().getId())));
    }

    private void placeInOrder(List<Lesson> order) {
        for (int position = 1; position <= order.size(); position++) {
            Lesson lesson = order.get(position - 1);
            if (lesson.getUnitPosition() != position) {
                lessonRepository.placeInUnit(lesson.getId(), position);
            }
        }
    }

    /**
     * Copies a lesson into a new draft right after it. The questions of a quiz that learners have taken stay locked, so a
     * mistake in one is corrected in a copy, which is published in place of the lesson. Corrections saved before the
     * questions were locked move into the copy.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public AdminClassResponses.LessonEditor copyLesson(SecurityUserDetails currentUser, Long lessonId, UUID operationId) {
        Long id = receipts.run(operationId, currentUser.getUserId(), List.of("lesson.copy", lessonId), Long.class,
                () -> createCopy(access.lockLesson(lessonId)));
        return lessonEditors.editor(id);
    }

    private Long createCopy(ClassAuthoringAccess.LockedLesson locked) {
        ClassAuthoringAccess.requireNotArchived(locked.coursePackage());
        Lesson lesson = locked.lesson();
        List<Lesson> order = lessonsOfUnit(lesson);
        Optional<Lesson> revision = content.revisionOf(lesson);
        Lesson copy = revisions.copyAsDraft(revision.orElse(lesson), content.nextLessonPosition(lesson.getModule()));
        order.add(order.indexOf(lesson) + 1, copy);
        placeInOrder(order);
        revision.filter(revisionDiff::correctionsWaiting).ifPresent(waiting -> {
            revisions.releaseCorrections(waiting);
            lesson.touch();
        });
        locked.coursePackage().touch();
        return copy.getId();
    }

    /** Audits an edit of a published class (learners see it at once); an edit of a draft class is not audited. */
    private void auditIfPublished(
            SecurityUserDetails currentUser, CoursePackage coursePackage, String action, String description) {
        if (coursePackage.getContentStatus() == ContentStatus.PUBLISHED) {
            access.audit(access.requireAdmin(currentUser), action, coursePackage, description);
        }
    }

    private List<Lesson> workingCopies(List<Lesson> lessons) {
        return lessons.isEmpty() ? List.of()
                : lessonRepository.findByRevisionOfIdIn(lessons.stream().map(Lesson::getId).toList());
    }

    private AdminClassResponses.ClassPage savedPage(CoursePackage coursePackage) {
        coursePackageRepository.flush();
        return page(coursePackage);
    }

    private AdminClassResponses.ClassPage page(CoursePackage coursePackage) {
        List<LearningModule> units = content.units(coursePackage);
        return page(coursePackage, units, content.lessonsByUnit(units));
    }

    private AdminClassResponses.ClassPage page(
            CoursePackage coursePackage, List<LearningModule> units, Map<Long, List<Lesson>> lessonsByUnit) {
        List<Lesson> lessons = ClassContentSupport.allLessons(lessonsByUnit);
        // As in the lesson editor: a working copy counts only while it differs in something learners would see (edits to
        // questions that learners have since locked can no longer be published).
        Set<Long> changedLessonIds = revisionDiff.changedLessonIds(workingCopies(lessons));
        List<AdminClassResponses.Unit> unitViews = new ArrayList<>();
        for (LearningModule unit : units) {
            List<AdminClassResponses.LessonRow> rows = lessonsByUnit.getOrDefault(unit.getId(), List.of()).stream()
                    .map(lesson -> new AdminClassResponses.LessonRow(
                            lesson.getId(),
                            lesson.getTitle(),
                            lesson.getContentStatus(),
                            changedLessonIds.contains(lesson.getId())))
                    .toList();
            unitViews.add(new AdminClassResponses.Unit(unit.getId(), unit.getTitle(), rows, unit.getUpdatedAt()));
        }
        LearningCategory category = coursePackage.getCategory();
        return new AdminClassResponses.ClassPage(
                coursePackage.getId(),
                coursePackage.getTitle(),
                coursePackage.getDescription(),
                category == null ? null : new LearningCategoryResponse(category.getId(), category.getName()),
                coursePackage.getBestAfterUnit(),
                coursePackage.getContentStatus(),
                (int) lessons.stream().filter(lesson -> lesson.getContentStatus() != ContentStatus.ARCHIVED).count(),
                coursePackage.getContentStatus() == ContentStatus.DRAFT ? 0 : enrolments.countLearners(coursePackage.getId()),
                unitViews,
                canPublish(coursePackage, lessons),
                detailsRevision(coursePackage),
                coursePackage.getUpdatedAt());
    }

    /**
     * Whether the class can go live: a draft with the shape of a class (Library · UI rules, Classes), exactly 2 units
     * holding published lessons and 4 to 6 published lessons in all. A unit without a published lesson does not count
     * (learners never see it).
     */
    static boolean canPublish(CoursePackage coursePackage, List<Lesson> lessons) {
        if (coursePackage.getContentStatus() != ContentStatus.DRAFT) {
            return false;
        }
        List<Lesson> published = lessons.stream()
                .filter(lesson -> lesson.getContentStatus() == ContentStatus.PUBLISHED)
                .toList();
        long units = published.stream().map(lesson -> lesson.getModule().getId()).distinct().count();
        return units == UNITS_PER_CLASS
                && published.size() >= MIN_LESSONS_TO_PUBLISH
                && published.size() <= MAX_LESSONS_TO_PUBLISH;
    }

    private String detailsRevision(CoursePackage coursePackage) {
        LearningCategory category = coursePackage.getCategory();
        var fields = new ClassRequests.ClassDetails(coursePackage.getTitle(), coursePackage.getDescription(),
                category == null ? null : category.getId(), coursePackage.getBestAfterUnit());
        return receipts.fingerprint(fields);
    }

    private boolean applyDetails(CoursePackage coursePackage, ClassRequests.ClassDetails request, String expectedRevision) {
        String title = contentSafetyService.requireSafeText(request.title(), 200, "Class title is required.");
        String description = contentSafetyService.optionalSafeText(request.description(), 2000);
        LearningCategory nextCategory = category(request.categoryId());
        Integer bestAfterUnit = request.bestAfterUnit();
        Long currentCategoryId = coursePackage.getCategory() == null ? null : coursePackage.getCategory().getId();
        boolean changed = !Objects.equals(coursePackage.getTitle(), title)
                || !Objects.equals(coursePackage.getDescription(), description)
                || !Objects.equals(currentCategoryId, request.categoryId())
                || !Objects.equals(coursePackage.getBestAfterUnit(), bestAfterUnit);
        if (!changed) {
            return false;
        }
        if (coursePackage.getId() != null && !detailsRevision(coursePackage).equals(expectedRevision)) {
            throw new ResponseStatusException(CONFLICT, "Class details changed. Review the saved details before saving again.");
        }
        coursePackage.setTitle(title);
        coursePackage.setDescription(description);
        coursePackage.setCategory(nextCategory);
        coursePackage.setBestAfterUnit(bestAfterUnit);
        return true;
    }

    private LearningCategory category(Long categoryId) {
        return categoryId == null ? null : learningCategoryRepository.findById(categoryId)
                .orElseThrow(() -> new ResponseStatusException(BAD_REQUEST, "Selected learning category does not exist."));
    }
}
