package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

import org.hibernate.Session;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.learn.AdminPracticeSetRowResponse;
import com.example.aichinese.dto.learn.PracticeCompleteResponse;
import com.example.aichinese.dto.learn.PracticeSetsResponse;
import com.example.aichinese.entity.DragDropActivity;
import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.ListeningExercise;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.TypingExercise;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.TextUtils;

import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;

/** The six activity tables share one rule for which sets belong to the platform Practice library. */
@Repository
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class PracticeSetDirectory {

    private final EntityManager entityManager;
    private final JdbcClient jdbc;
    private final LearningPlanRepository plans;

    private record Source(Class<? extends PracticeActivityContent> entity, String table, String itemCount) {
        String from() {
            return " from " + table + " a";
        }

        /** Composes the platform Practice library scope ({@code lesson_id is null} for shared class-activity tables) with extra predicates. */
        String where(String... extra) {
            List<String> clauses = new ArrayList<>(extra.length + 1);
            if (LessonActivity.class.isAssignableFrom(entity)) {
                clauses.add("a.lesson_id is null");
            }
            for (String clause : extra) {
                if (clause != null && !clause.isEmpty()) {
                    clauses.add(clause);
                }
            }
            return clauses.isEmpty() ? "" : " where " + String.join(" and ", clauses);
        }
    }

    private static final Map<PracticeType, Source> SOURCES = Map.of(
            PracticeType.FLASHCARDS, new Source(Flashcard.class, "flashcards", childCount("flashcard_items", "flashcard_id")),
            PracticeType.LISTENING, new Source(ListeningExercise.class, "listening_exercises",
                    "json_length(a.question_payload, '$.questions')"),
            PracticeType.TRACING, new Source(TracingExercise.class, "tracing_exercises", "1"),
            PracticeType.DRAG_DROP, new Source(DragDropActivity.class, "drag_drop_activities",
                    childCount("drag_drop_items", "drag_drop_activity_id")),
            PracticeType.MATCHING, new Source(MatchingGame.class, "matching_games",
                    childCount("matching_game_items", "matching_game_id")),
            PracticeType.TYPING, new Source(TypingExercise.class, "typing_exercises", "json_length(a.word_payload, '$.words')"));

    private static String childCount(String table, String parent) {
        return "(select count(*) from " + table + " i where i." + parent + " = a.id)";
    }

    Optional<PracticeActivityContent> find(PracticeType type, Long id) {
        return find(type, id, false);
    }

    /** Grading holds a shared lock on the same parent row the editor locks before replacing its items. */
    Optional<PracticeActivityContent> find(PracticeType type, Long id, boolean lockForGrading) {
        Source source = SOURCES.get(type);
        String sql = "select a.*" + source.from() + source.where("a.id = :id") + (lockForGrading ? " for share" : "");
        return entityManager.unwrap(Session.class)
                .createNativeQuery(sql, source.entity)
                .addSynchronizedEntityClass(source.entity)
                .setParameter("id", id).uniqueResultOptional().map(PracticeActivityContent.class::cast);
    }

    PracticeActivityContent require(PracticeType type, Long id) {
        return find(type, id).orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Practice set not found."));
    }

    /** Platform sets for the demo fixtures, oldest first. */
    public List<PracticeActivityContent> sets(PracticeType type, ContentStatus status) {
        Source source = SOURCES.get(type);
        var query = entityManager.unwrap(Session.class).createNativeQuery(
                "select a.*" + source.from() + source.where(status == null ? null : "a.content_status = :status")
                        + " order by a.id", source.entity)
                .addSynchronizedEntityClass(source.entity);
        if (status != null) {
            query.setParameter("status", status.name());
        }
        return List.copyOf(query.list());
    }

    /**
     * Where a set of this level stands among the ones suggested to a student at {@code :level}: that level and those above
     * it first, nearest first, then the easier ones, nearest first as well, and a set without a level last. At HSK 1 it is
     * the order of the levels. Every suggestion uses it, so Home, the plan and Practice name the same set.
     */
    private static String standing(String hskLevel) {
        return "%1$s is null, coalesce(%1$s < :level, 0), coalesce(abs(%1$s - :level), 0)".formatted(hskLevel);
    }

    /** The level the student's plan placed them at; HSK 1 before that level and without a plan. */
    private int level(StudentProfile student) {
        return plans.findActivePlacement(student).map(placed -> Math.max(1, placed.hsk())).orElse(1);
    }

    List<PracticeSetsResponse.Summary> studentSets(PracticeType type, StudentProfile student) {
        Source source = SOURCES.get(type);
        String query = "select a.id, a.title, a.hsk_level, " + source.itemCount + " as item_count, a.xp_reward,"
                + " (p.first_success is not null) as done, (p.first_success is null and p.activity_id is not null) as started"
                + publishedWithProgress(type) + " order by " + standing("a.hsk_level") + ", a.id";
        return jdbc.sql(query).param("student", student.getId()).param("level", level(student))
                .query(PracticeSetsResponse.Summary.class).list();
    }

    /** Prefer an unfinished set after the current one, then wrap. With every set done, offer only its successor. */
    Optional<PracticeCompleteResponse.NextSet> nextSet(
            PracticeType type, StudentProfile student, PracticeActivityContent current) {
        String candidates = "select a.id, a.title, a.hsk_level, (p.first_success is not null) as done, ("
                + standing("a.hsk_level") + ", a.id) > (" + standing(":currentLevel") + ", :current) as later"
                + publishedWithProgress(type) + " and a.id <> :current";
        return jdbc.sql("select id, title from (" + candidates + ") candidates where done = 0 or later"
                        + " order by done, later desc, " + standing("hsk_level") + ", id limit 1")
                .param("student", student.getId()).param("level", level(student))
                .param("current", current.getId()).param("currentLevel", current.getHskLevel())
                .query(PracticeCompleteResponse.NextSet.class).optional();
    }

    /** The set the learning plan suggests: the one Practice opens, the first unfinished in the order of its list. */
    public Optional<PracticeCompleteResponse.NextSet> firstUnfinished(PracticeType type, StudentProfile student) {
        return jdbc.sql("select a.id, a.title" + publishedWithProgress(type)
                        + " and p.first_success is null order by " + standing("a.hsk_level") + ", a.id limit 1")
                .param("student", student.getId()).param("level", level(student))
                .query(PracticeCompleteResponse.NextSet.class).optional();
    }

    /** Published library sets (a) and the student's first fully correct run of each set (p.first_success). */
    static String publishedWithProgress(PracticeType type) {
        Source source = SOURCES.get(type);
        return source.from() + """
                 left join (
                     select activity_id, min(case when item_count > 0 and correct_count = item_count
                                                  then created_at end) as first_success
                     from practice_completions where student_id = :student and practice_type = '%s'
                     group by activity_id
                 ) p on p.activity_id = a.id
                """.formatted(type.name()) + source.where("a.content_status = 'PUBLISHED'");
    }

    /** Check all six types at startup without counting every set or including class activities. */
    public List<PracticeType> missingPlatformTypes() {
        String query = SOURCES.entrySet().stream().map(entry -> {
            Source source = entry.getValue();
            return "select '" + entry.getKey().name() + "' where not exists (select 1" + source.from() + source.where() + ")";
        }).collect(Collectors.joining(" union all "));
        return jdbc.sql(query).query(PracticeType.class).list();
    }

    public PageResponse<AdminPracticeSetRowResponse> adminSets(
            String keyword, PracticeType practiceType, ContentStatus status, int page, int size) {
        String normalizedKeyword = TextUtils.lowerCaseOrNull(keyword);
        boolean filterStatus = status != null;
        boolean filterKeyword = normalizedKeyword != null;
        var request = PaginationUtils.pageRequest(page, size);
        var parameters = new MapSqlParameterSource()
                .addValue("limit", request.getPageSize())
                .addValue("offset", request.getOffset());
        if (filterStatus) {
            parameters.addValue("status", status.name());
        }
        if (filterKeyword) {
            parameters.addValue("keyword", normalizedKeyword);
        }
        List<PracticeType> types = practiceType == null ? List.of(PracticeType.values()) : List.of(practiceType);
        String countUnion = types.stream()
                .map(type -> adminCountRows(type, filterStatus, filterKeyword))
                .collect(Collectors.joining(" union all "));
        long total = jdbc.sql("select coalesce(sum(cnt), 0) from (" + countUnion + ") library")
                .paramSource(parameters).query(Long.class).single();
        if (request.getOffset() >= total) {
            return new PageResponse<>(List.of(), request.getPageNumber(), request.getPageSize(), total);
        }
        String rowsUnion = types.stream()
                .map(type -> adminRows(type, filterStatus, filterKeyword))
                .collect(Collectors.joining(" union all "));
        List<AdminPracticeSetRowResponse> rows = jdbc.sql("select library.* from (" + rowsUnion + ") library"
                        + " order by updated_at desc, id desc, type_order limit :limit offset :offset")
                .paramSource(parameters).query(AdminPracticeSetRowResponse.class).list();
        return new PageResponse<>(rows, request.getPageNumber(), request.getPageSize(), total);
    }

    private static String adminRows(PracticeType type, boolean filterStatus, boolean filterKeyword) {
        Source source = SOURCES.get(type);
        return "select a.id, '" + type.name() + "' as type, a.title, a.hsk_level, a.content_status as status,"
                + " a.updated_at, " + type.ordinal() + " as type_order" + adminFilterFrom(source, filterStatus, filterKeyword);
    }

    private static String adminCountRows(PracticeType type, boolean filterStatus, boolean filterKeyword) {
        return "select count(*) as cnt" + adminFilterFrom(SOURCES.get(type), filterStatus, filterKeyword);
    }

    private static String adminFilterFrom(Source source, boolean filterStatus, boolean filterKeyword) {
        return source.from() + source.where(
                filterStatus ? "a.content_status = :status" : null,
                filterKeyword ? "locate(:keyword, lower(a.title)) > 0" : null);
    }
}
