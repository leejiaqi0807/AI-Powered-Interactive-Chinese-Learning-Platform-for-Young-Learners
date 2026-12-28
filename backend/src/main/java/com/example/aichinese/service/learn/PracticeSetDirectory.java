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
import com.example.aichinese.entity.LearningPlan;
import com.example.aichinese.entity.ListeningExercise;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.TypingExercise;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.MandarinLevel;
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

    private record Source(Class<? extends PracticeActivityContent> entity, String table, String itemCount, String hasItems) {
        static Source children(Class<? extends PracticeActivityContent> entity, String table, String child, String parent) {
            String rows = " from " + child + " i where i." + parent + " = a.id";
            return new Source(entity, table, "(select count(*)" + rows + ")", "exists (select 1" + rows + ")");
        }

        static Source payload(Class<? extends PracticeActivityContent> entity, String table,
                String column, String key, String answerField) {
            // Look for an actual item without extracting the array. JSON_LENGTH also counts nulls and placeholders.
            String hasAnswer = "json_contains_path(a." + column + ", 'one', '$." + key + "[*]." + answerField + "')";
            return new Source(entity, table, "json_length(a." + column + ", '$." + key + "')",
                    "if(json_valid(a." + column + "), " + hasAnswer + ", false)");
        }

        String from() {
            return " from " + table + " a";
        }

        /** Composes the platform Practice library scope ({@code lesson_id is null} for shared class-activity tables) with extra predicates. */
        String where(String... extra) {
            List<String> clauses = new ArrayList<>(List.of(extra));
            if (LessonActivity.class.isAssignableFrom(entity)) {
                clauses.addFirst("a.lesson_id is null");
            }
            return clauses.isEmpty() ? "" : " where " + String.join(" and ", clauses);
        }

        /** Older sets may predate publication checks. Never offer an empty run or grade it as 0/0. */
        String published() {
            return where("a.content_status = 'PUBLISHED'", hasItems);
        }
    }

    private static final Map<PracticeType, Source> SOURCES = Map.of(
            PracticeType.FLASHCARDS, Source.children(Flashcard.class, "flashcards", "flashcard_items", "flashcard_id"),
            PracticeType.LISTENING, Source.payload(ListeningExercise.class, "listening_exercises",
                    "question_payload", "questions", "answer"),
            // Match TextUtils.tracingCharacterCount: at least one base character to draw.
            PracticeType.TRACING, new Source(TracingExercise.class, "tracing_exercises", "1",
                    "a.stroke_count > 0 and regexp_like(a.target_character,"
                            + " '[^[:Z:][:Cc:][:Cf:][:Cs:][:M:][:Default_Ignorable_Code_Point:]]')"),
            PracticeType.DRAG_DROP, Source.children(DragDropActivity.class, "drag_drop_activities",
                    "drag_drop_items", "drag_drop_activity_id"),
            PracticeType.MATCHING, Source.children(MatchingGame.class, "matching_games", "matching_game_items", "matching_game_id"),
            PracticeType.TYPING, Source.payload(TypingExercise.class, "typing_exercises", "word_payload", "words", "hanzi"));

    private static final String STATUS_FILTER = "(:status is null or a.content_status = :status)";
    // Fold case, then match literally. The default MySQL collation also folds pinyin tones.
    private static final String TITLE_FILTER =
            "(:keyword is null or locate(:keyword, lower(a.title) collate utf8mb4_0900_bin) > 0)";

    /** Grading and publication notices share the parent row the editor locks before changing the set. */
    Optional<PracticeActivityContent> findPublished(PracticeType type, Long id, boolean lockForRead) {
        Source source = SOURCES.get(type);
        return find(source, id, source.published() + " and a.id = :id" + (lockForRead ? " for share" : ""));
    }

    private Optional<PracticeActivityContent> find(Source source, Long id, String where) {
        return entityManager.unwrap(Session.class)
                .createNativeQuery("select a.*" + source.from() + where, source.entity)
                .addSynchronizedEntityClass(source.entity)
                .setParameter("id", id).uniqueResultOptional().map(PracticeActivityContent.class::cast);
    }

    PracticeActivityContent require(PracticeType type, Long id) {
        Source source = SOURCES.get(type);
        return find(source, id, source.where("a.id = :id"))
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Practice set not found."));
    }

    /** Platform sets for the demo fixtures, oldest first. */
    public List<PracticeActivityContent> sets(PracticeType type, ContentStatus status) {
        Source source = SOURCES.get(type);
        return List.copyOf(entityManager.unwrap(Session.class)
                .createNativeQuery("select a.*" + source.from() + source.where(STATUS_FILTER) + " order by a.id", source.entity)
                .addSynchronizedEntityClass(source.entity)
                .setParameter("status", status == null ? null : status.name(), String.class).list());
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
        return plans.findActivePlacement(student).map(MandarinLevel::pathLevel).orElse(1);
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

    /** Reuse the plan being shown. A setup draft does not change the order in Practice until it is started. */
    public Optional<PracticeCompleteResponse.NextSet> firstUnfinished(PracticeType type, LearningPlan plan) {
        int level = plan.isActive() ? plan.getPlacedLevel().pathLevel() : 1;
        return jdbc.sql("select a.id, a.title" + publishedWithProgress(type)
                        + " and p.first_success is null order by " + standing("a.hsk_level") + ", a.id limit 1")
                .param("student", plan.getStudent().getId()).param("level", level)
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
                """.formatted(type.name()) + source.published();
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
        List<PracticeType> types = practiceType == null ? List.of(PracticeType.values()) : List.of(practiceType);
        String library = " from (" + types.stream().map(PracticeSetDirectory::adminRows).collect(Collectors.joining(" union all "))
                + ") practice_sets";
        var request = PaginationUtils.pageRequest(page, size);
        var parameters = new MapSqlParameterSource()
                .addValue("keyword", TextUtils.lowerCaseOrNull(keyword))
                .addValue("status", status == null ? null : status.name())
                .addValue("limit", request.getPageSize())
                .addValue("offset", request.getOffset());
        long total = jdbc.sql("select count(*)" + library).paramSource(parameters).query(Long.class).single();
        List<AdminPracticeSetRowResponse> rows = List.of();
        if (request.getOffset() < total) {
            rows = jdbc.sql("select practice_sets.*" + library
                            + " order by updated_at desc, id desc, type_order limit :limit offset :offset")
                    .paramSource(parameters).query(AdminPracticeSetRowResponse.class).list();
        }
        return new PageResponse<>(rows, request.getPageNumber(), request.getPageSize(), total);
    }

    private static String adminRows(PracticeType type) {
        Source source = SOURCES.get(type);
        return "select a.id, '" + type.name() + "' as type, a.title, a.hsk_level, a.content_status as status,"
                + " a.updated_at, " + type.ordinal() + " as type_order" + source.from()
                + source.where(STATUS_FILTER, TITLE_FILTER);
    }
}
