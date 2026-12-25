package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.classes.ClassResponses;
import com.example.aichinese.dto.content.LearningCategoryResponse;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.LearningCategory;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.LearningCategoryRepository;
import com.example.aichinese.util.PaginationUtils;

import lombok.RequiredArgsConstructor;

/**
 * The class catalogue (public Classes page and the student's Find classes) and the class preview before joining:
 * published classes with their units and lesson titles. Lesson content opens only after joining.
 */
@Service
@RequiredArgsConstructor
public class ClassCatalogueService {

    private final ClassContentSupport content;
    private final CoursePackageRepository coursePackageRepository;
    private final LearningCategoryRepository categoryRepository;

    @Transactional(readOnly = true)
    public List<LearningCategoryResponse> topics() {
        return categoryRepository.findAllByOrderBySortOrderAscNameAsc();
    }

    /** Public catalogue when studentId is null. Signed-in learners see only classes they can join. */
    @Transactional(readOnly = true)
    public PageResponse<ClassResponses.ClassCard> search(Long studentId, int page, int size) {
        Page<ClassResponses.ClassCard> classes = PaginationUtils.readPage(PaginationUtils.pageRequest(page, size),
                request -> coursePackageRepository.findCatalogue(studentId, request));
        return PageResponse.from(classes);
    }

    /** The public class page, of a class in the catalogue. */
    @Transactional(readOnly = true)
    public ClassResponses.ClassPreview preview(Long classId) {
        return preview(content.requireClass(classId));
    }

    /** The preview of a class in the catalogue (the public class page, a learner's before joining); else not found. */
    ClassResponses.ClassPreview preview(CoursePackage coursePackage) {
        if (coursePackage.getContentStatus() != ContentStatus.PUBLISHED) {
            throw new ResponseStatusException(NOT_FOUND, ClassContentSupport.CLASS_NOT_FOUND);
        }
        List<LearningModule> units = content.units(coursePackage);
        Map<Long, List<Lesson>> lessonsByUnit = content.lessonsByUnit(units);
        List<ClassResponses.UnitPreview> result = new ArrayList<>();
        for (int index = 0; index < units.size(); index++) {
            LearningModule unit = units.get(index);
            List<ClassResponses.LessonPreview> lessons = lessonsByUnit.getOrDefault(unit.getId(), List.of()).stream()
                    .filter(ClassContentSupport::isLessonLive)
                    .map(lesson -> new ClassResponses.LessonPreview(lesson.getId(), lesson.getTitle()))
                    .toList();
            if (!lessons.isEmpty()) {
                result.add(new ClassResponses.UnitPreview(unit.getId(), index + 1, unit.getTitle(), lessons));
            }
        }
        if (result.isEmpty()) {
            throw new ResponseStatusException(NOT_FOUND, ClassContentSupport.CLASS_NOT_FOUND);
        }
        List<Long> ids = result.stream().flatMap(unit -> unit.lessons().stream())
                .map(ClassResponses.LessonPreview::id).toList();
        var videos = content.videoByLesson(ids);
        return new ClassResponses.ClassPreview(card(coursePackage, ids, videos::get), result);
    }

    static ClassResponses.ClassCard card(CoursePackage coursePackage, List<Long> lessonIds,
            Function<Long, RecordedLessonVideo> videoFor) {
        // Never report a partial duration if even one active video has an unknown length.
        Long seconds = 0L;
        for (Long id : lessonIds) {
            var video = videoFor.apply(id);
            if (video == null || video.getDurationSeconds() == null) {
                seconds = null;
                break;
            }
            seconds += video.getDurationSeconds();
        }
        LearningCategory topic = coursePackage.getCategory();
        return new ClassResponses.ClassCard(coursePackage.getId(), coursePackage.getTitle(), coursePackage.getDescription(),
                topic == null ? null : topic.getName(), coursePackage.getOpenBestAfterUnit(), lessonIds.size(), seconds);
    }

    /** The number of classes a learner can still find, without building their catalogue cards. */
    long countFor(Long studentId) {
        return coursePackageRepository.countCatalogue(studentId);
    }
}
