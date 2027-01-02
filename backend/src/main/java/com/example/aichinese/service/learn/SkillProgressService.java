package com.example.aichinese.service.learn;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.learn.SkillProgressResponse;
import com.example.aichinese.dto.learn.SkillProgressResponse.Skill;
import com.example.aichinese.dto.learn.SkillProgressResponse.SkillRow;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.RewardRules;
import com.example.aichinese.service.StudentLearningAccessService;

import lombok.RequiredArgsConstructor;

/**
 * The Skills card of the Progress page, read from real completions and nothing else. A skill's items are the published
 * Practice sets of its types and the lessons of the published Learn units it maps to (bonus chests, reviews and
 * checkpoints mix skills, so they do not count). An item is completed the first time the student finishes it: a
 * Practice set when every item was right, a Learn lesson when it was finished.
 */
@Service
@RequiredArgsConstructor
public class SkillProgressService {

    // One row per published item and assessed skill, including unfinished items. Typing mixes skills and has no single skill to count.
    private static final String SKILL_ITEMS = String.join(" union all ",
            practiceItems(PracticeType.FLASHCARDS, Skill.VOCABULARY),
            practiceItems(PracticeType.MATCHING, Skill.VOCABULARY),
            practiceItems(PracticeType.LISTENING, Skill.LISTENING),
            practiceItems(PracticeType.TRACING, Skill.CHARACTERS),
            practiceItems(PracticeType.DRAG_DROP, Skill.SENTENCES),
            """
            select k.skill, c.first_completed_at, null as practice_type
            from learn_lessons l join learn_units u on u.id = l.unit_id
            join (
                select distinct lesson_id, case
                    when question_kind in ('LISTEN_CHOOSE', 'LISTEN_BUILD') then 'LISTENING'
                    when question_kind in ('HANZI', 'PINYIN') then 'CHARACTERS'
                    when question_kind = 'MEANING' then 'VOCABULARY'
                    when question_kind = 'TRANSLATE_BUILD' then 'SENTENCES'
                end as skill
                from learn_questions
            ) k on k.lesson_id = l.id
            left join learn_lesson_completions c on c.lesson_id = l.id and c.student_id = :student
            where l.lesson_kind = 'LESSON' and u.publish_status = 'PUBLISHED'
            """);

    private static final String SKILL_COUNTS = """
            select skill, count(*) as total, count(first_completed_at) as done,
                   count(case when first_completed_at < :weekStart then 1 end) as done_before,
                   count(*) - count(practice_type) as lessons,
                   min(case when first_completed_at is null then practice_type end) as next_practice
            from (
            """ + SKILL_ITEMS + ") items group by skill";

    private final JdbcClient jdbc;
    private final LearnClock clock;
    private final StudentLearningAccessService accessService;

    @Transactional(readOnly = true)
    public SkillProgressResponse skills(SecurityUserDetails currentUser) {
        StudentProfile student = accessService.requireStudent(currentUser);
        var completed = new EnumMap<Skill, Counts>(Skill.class);
        jdbc.sql(SKILL_COUNTS).param("student", student.getId()).param("weekStart", Timestamp.valueOf(clock.weekStart()))
                .query(Counts.class).list().forEach(counts -> completed.put(counts.skill(), counts));

        List<SkillRow> rows = new ArrayList<>();
        boolean anyCompleted = false;
        SkillRow weakest = null;
        for (Skill skill : Skill.values()) {
            Counts counts = completed.get(skill);
            if (counts == null) {
                rows.add(new SkillRow(skill, 0, 0, 0));
                continue;
            }
            int percent = RewardRules.progressPercent(counts.done(), counts.total());
            int before = RewardRules.progressPercent(counts.doneBefore(), counts.total());
            SkillRow row = new SkillRow(skill, percent, percent - before, counts.total());
            rows.add(row);
            anyCompleted |= counts.done() > 0;
            if (weakest == null || percent < weakest.percent()) {
                weakest = row;
            }
        }
        if (weakest == null) {
            // Nothing is published yet.
            return new SkillProgressResponse(rows, null, null);
        }
        PracticeType nextPractice = completed.get(weakest.skill()).nextPractice();
        if (anyCompleted) {
            return new SkillProgressResponse(rows, weakest.skill(), nextPractice);
        }
        // Start on the learner's own path if available, even for placements above Unit 1.
        boolean hasLessons = completed.values().stream().anyMatch(counts -> counts.lessons() > 0);
        return new SkillProgressResponse(rows, null, hasLessons ? null : nextPractice);
    }

    private static String practiceItems(PracticeType type, Skill skill) {
        return "select '" + skill.name() + "' as skill, p.first_success as first_completed_at, '"
                + type.name() + "' as practice_type"
                + PracticeSetDirectory.publishedWithProgress(type);
    }

    private record Counts(Skill skill, long total, long done, long doneBefore, long lessons, PracticeType nextPractice) {
    }
}
