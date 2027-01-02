package com.example.aichinese.service.learn;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.entity.PracticeAnswer;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.MistakeSource;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.PracticeAnswerRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.StudentLearningAccessService;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;

/**
 * Evidence of recall is separate from lesson credit. Only live, joined lessons the student finished can
 * supply a task. The client receives a prompt, never the target or authority to advance the schedule.
 */
@Service
@RequiredArgsConstructor
public class TransferService {
    private final JdbcClient jdbc;
    private final LearnClock clock;
    private final StudentLearningAccessService access;
    private final PracticeAnswerRepository answers;
    private final MistakeService mistakes;
    private final TransferVariants variants;

    public record Task(long lessonId, String title, String prompt, String key, int round, boolean variation) {}
    public record Coach(Task task, int retained, int learning, int due, String focus, String target, int waiting, Long minutesUntilNext) {}
    public record Submission(@NotBlank @Size(max=120) String key, @NotBlank @Size(max=200) String answer) {}
    public record Result(boolean correct, String expected, String pinyin, String meaning) {}
    private record Phrase(long lessonId, String title, String chinese, String pinyin, String meaning) {}
    private record History(long id, long successes, long attempts, LocalDateTime lastPass) {}
    private record Challenge(Task task, Phrase phrase, List<Phrase> phrases) {}
    private record Schedule(List<Challenge> due, int retained, int learning, Long minutesUntilNext) {}

    @Transactional(readOnly = true)
    public Coach next(SecurityUserDetails user, Long lessonId) {
        StudentProfile student = access.requireStudent(user);
        Schedule schedule = schedule(student, lessonId);
        var ai = jdbc.sql("""
                select a.check_type, a.target_text from ai_practice_checks a
                where a.student_user_id = ? and a.deleted_at is null and a.score < 70
                  and a.created_at >= ? and not exists (
                    select 1 from ai_practice_checks b where b.student_user_id = a.student_user_id
                      and b.deleted_at is null and b.check_type = a.check_type and b.target_text = a.target_text
                      and b.id > a.id)
                order by a.id desc limit 1
                """).params(user.getUserId(), clock.serverNow().minusDays(14))
                .query((rs, i) -> List.of(rs.getString(1), rs.getString(2))).optional().orElse(List.of("", ""));
        int waiting = jdbc.sql("select count(*) from learning_mistakes where student_id = ? and cleared_at is null")
                .param(student.getId()).query(Integer.class).single();
        return new Coach(schedule.due().isEmpty() ? null : schedule.due().getFirst().task(),
                schedule.retained(), schedule.learning(), schedule.due().size(), ai.getFirst(), ai.getLast(), waiting, schedule.minutesUntilNext());
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public Result submit(SecurityUserDetails user, long lessonId, Submission submission) {
        StudentProfile student = access.requireLockedStudent(user);
        Challenge challenge = schedule(student, lessonId).due().stream()
                .filter(task -> task.task().key().equals(submission.key())).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.CONFLICT, "Refresh this practice task."));
        Phrase target = challenge.phrase();
        String ref = "TRANSFER#" + lessonId;
        boolean correct = LearnAnswers.matches(target.chinese(), submission.answer());
        PracticeAnswer row = new PracticeAnswer();
        row.setStudent(student);
        row.setPracticeType(PracticeType.TYPING);
        row.setItemRef(ref);
        row.setCorrect(correct);
        row.setCreatedAt(clock.serverNow());
        answers.save(row);
        if (!correct) {
            List<String> options = new ArrayList<>(challenge.phrases().stream().map(Phrase::chinese).distinct().toList());
            if (options.size() < 2) options.add(submission.answer().strip());
            Collections.shuffle(options);
            var item = new GradableItem(AnswerKind.CHOICE, null, challenge.task().prompt(), null, null, null, null,
                    options.stream().map(text -> new ChoiceOptionDto(text, null)).toList(), List.of(),
                    target.chinese(), target.chinese() + " · " + target.pinyin());
            mistakes.recordLocked(student, MistakeSource.PRACTICE, ref + "#" + challenge.task().round(),
                    "Classes · " + target.title(), item, submission.answer(), false);
        }
        return new Result(correct, target.chinese(), target.pinyin(), target.meaning());
    }

    private Schedule schedule(StudentProfile student, Long lessonId) {
        var phrases = jdbc.sql("""
                select l.id, l.title, k.chinese, k.pinyin, k.meaning
                from lesson_progress p join lessons l on l.id = p.lesson_id
                join learning_modules m on m.id = l.module_id
                join course_packages c on c.id = m.course_package_id
                join class_enrolments e on e.course_package_id = c.id and e.student_id = p.student_id
                join lesson_key_phrases k on k.lesson_id = l.id
                where p.student_id = ? and p.completed = true and l.content_status = 'PUBLISHED'
                    and c.content_status = 'PUBLISHED' and (? = 0 or l.id = ?)
                order by p.completed_at, l.id, k.sort_order, k.id
                """).params(student.getId(), lessonId == null ? 0L : lessonId, lessonId == null ? 0L : lessonId)
                .query((rs,i) -> new Phrase(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4),
                        rs.getString(5))).list();
        if (phrases.isEmpty()) return new Schedule(List.of(), 0, 0, null);
        var history = jdbc.sql("""
                select substring(item_ref,10), sum(if(correct,1,0)), count(*), max(if(correct,created_at,null))
                from practice_answers where student_id = ? and item_ref like 'TRANSFER#%' group by item_ref
                """).param(student.getId()).query((rs,i) -> new History(rs.getLong(1), rs.getLong(2),
                        rs.getLong(3), rs.getObject(4, LocalDateTime.class))).list().stream()
                .collect(java.util.stream.Collectors.toMap(History::id, h -> h));
        List<Challenge> due = new ArrayList<>();
        int retained = 0;
        int learning = 0;
        LocalDateTime now = clock.serverNow();
        Long next = null;
        var byLesson = phrases.stream().collect(java.util.stream.Collectors.groupingBy(
                Phrase::lessonId, java.util.LinkedHashMap::new, java.util.stream.Collectors.toList()));
        for (var entry : byLesson.entrySet()) {
            long id = entry.getKey();
            History h = history.getOrDefault(id, new History(id, 0, 0, null));
            if (h.successes() >= 3) {
                retained++;
                continue;
            }
            learning++;
            if (h.lastPass() != null) {
                var unlock = h.lastPass().plusDays(h.successes() == 1 ? 1 : 7);
                if (unlock.isAfter(now)) {
                    long minutes = java.time.Duration.between(now, unlock).plusSeconds(60).minusNanos(1).toMinutes();
                    if (next == null || minutes < next) next = minutes;
                    continue;
                }
            }
            List<Phrase> pool = entry.getValue();
            int round = (int) h.successes();
            Phrase target = pool.get(round % pool.size());
            var first = pool.getFirst();
            var variant = round == 2 ? variants.forModel(first.title(), first.chinese()) : null;
            if (variant != null) {
                target = new Phrase(id, first.title(), variant.answer(), variant.pinyin(), variant.prompt());
                pool = new ArrayList<>(pool.subList(Math.min(2, pool.size()), pool.size()));
                pool.add(target);
            }
            String key = id + "-" + h.attempts() + "-" + Integer.toUnsignedString(Objects.hash(target));
            Task task = new Task(id, target.title(), target.meaning(), key, round + 1, variant != null);
            due.add(new Challenge(task, target, pool));
        }
        return new Schedule(due, retained, learning, next);
    }
}
