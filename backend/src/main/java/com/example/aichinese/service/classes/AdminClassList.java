package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.util.List;
import java.util.Set;

import org.springframework.data.domain.PageRequest;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.classes.AdminClassResponses.ContentRow;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.repository.LessonRepository;
import com.example.aichinese.util.EnumLookups;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/** The admin content list combines classes and their lessons in one ordered result. */
@Service
@RequiredArgsConstructor
public class AdminClassList {

    private static final String CLASS_SELECT = """
            select 'CLASS' as type, c.id, c.title, c.id as class_id,
                   cast(null as char character set utf8mb4) as class_title,
                   c.content_status as status, c.updated_at, false as has_unpublished_changes
            from course_packages c
            """;
    private static final String LESSON_SELECT = """
            select 'LESSON' as type, l.id, l.title, c.id as class_id, c.title as class_title,
                   l.content_status as status,
                   greatest(l.updated_at, coalesce(rev.updated_at, l.updated_at)) as updated_at,
                   rev.id is not null as has_unpublished_changes
            from course_packages c
            join learning_modules u on u.course_package_id = c.id
            join lessons l on l.module_id = u.id
            left join lessons rev on rev.revision_of_lesson_id = l.id
            where l.revision_of_lesson_id is null
            """;
    // Fold case, then match literally. The default MySQL collation also folds pinyin tones.
    private static final String FILTER_CLAUSE = """
             where (:status is null or content.status = :status)
               and (:keyword is null or locate(:keyword, lower(content.title) collate utf8mb4_0900_bin) > 0
                    or locate(:keyword, lower(content.class_title) collate utf8mb4_0900_bin) > 0)
            """;

    private final JdbcClient jdbc;
    private final LessonRepository lessonRepository;
    private final LessonRevisionDiff revisionDiff;

    /** A lesson's unpublished edits affect its place in the list while its published title stays visible. */
    @Transactional(readOnly = true)
    public PageResponse<ContentRow> list(String keyword, String type, String status, int page, int size) {
        String source = switch (EnumLookups.filterValue(type)) {
            case "CLASS" -> CLASS_SELECT;
            case "LESSON" -> LESSON_SELECT;
            case null -> CLASS_SELECT + " union all " + LESSON_SELECT;
            default -> throw new ResponseStatusException(BAD_REQUEST, "Type must be CLASS or LESSON.");
        };
        ContentStatus statusFilter = EnumLookups.filter(ContentStatus.class, status, "Status filter is not supported.");
        String filteredRows = " from (" + source + ") content " + FILTER_CLAUSE;
        PageRequest request = PaginationUtils.pageRequest(page, size);
        var parameters = new MapSqlParameterSource()
                .addValue("keyword", TextUtils.lowerCaseOrNull(keyword))
                .addValue("status", statusFilter == null ? null : statusFilter.name())
                .addValue("limit", request.getPageSize())
                .addValue("offset", request.getOffset());
        long total = jdbc.sql("select count(*)" + filteredRows).paramSource(parameters).query(Long.class).single();
        List<ContentRow> rows = List.of();
        if (request.getOffset() < total) {
            rows = jdbc.sql("select content.*" + filteredRows + """
                    order by updated_at desc, type, id desc
                    limit :limit offset :offset
                    """)
                    .paramSource(parameters).query(ContentRow.class).list();
        }
        return new PageResponse<>(withRealChanges(rows), request.getPageNumber(), request.getPageSize(), total);
    }

    /** A working copy can hold nothing to publish: it counts only while it differs in something learners would see. */
    private List<ContentRow> withRealChanges(List<ContentRow> rows) {
        List<Long> copied = rows.stream().filter(ContentRow::hasUnpublishedChanges).map(ContentRow::id).toList();
        if (copied.isEmpty()) {
            return rows;
        }
        Set<Long> changed = revisionDiff.changedLessonIds(lessonRepository.findByRevisionOfIdIn(copied));
        return rows.stream().map(row -> changed.contains(row.id()) ? row : row.withoutChanges()).toList();
    }
}
