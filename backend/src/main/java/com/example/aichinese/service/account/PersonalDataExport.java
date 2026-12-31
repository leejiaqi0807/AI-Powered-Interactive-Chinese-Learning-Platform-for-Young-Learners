package com.example.aichinese.service.account;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.User;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.util.LanguageCodes;
import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class PersonalDataExport {
    private final AuthService auth;
    private final PrivacyLedger ledger;
    private final JdbcTemplate db;
    private static final String STUDENT = " (SELECT id FROM student_profiles WHERE user_id=?)";
    // Fixed projections only. No shared conversations with support staff, internal reviews or security material.
    private static final Map<String, String> SECTIONS = Map.ofEntries(
        Map.entry("profile", "SELECT display_name,email,preferred_language,created_at,email_verified_at FROM users WHERE id=?"),
        Map.entry("progress", "SELECT total_points,daily_goal_xp,plan_setup_state,hint_mode FROM student_profiles WHERE user_id=?"),
        Map.entry("enrolments", "SELECT course_package_id,joined_at FROM class_enrolments WHERE student_id=" + STUDENT),
        Map.entry("lessons", "SELECT lesson_id,completed,last_accessed_at,completed_at FROM lesson_progress WHERE student_id=" + STUDENT),
        Map.entry("videos", "SELECT recorded_video_id,completed FROM video_progress WHERE student_id=" + STUDENT),
        Map.entry("activities", "SELECT lesson_id,activity_type,activity_id,completed_at,times_completed FROM class_activity_completions WHERE student_id=" + STUDENT),
        Map.entry("path", "SELECT lesson_id,best_accuracy,attempts,last_completed_at FROM learn_lesson_completions WHERE student_id=" + STUDENT),
        Map.entry("plans", "SELECT version,active,goal_text,reason_text,goal_title,goal_summary,deadline,ai_assisted FROM learning_plans WHERE student_id=" + STUDENT),
        Map.entry("points", "SELECT created_at,points_delta,source_type,reason FROM points_transactions WHERE student_id=" + STUDENT),
        Map.entry("badges", "SELECT badge_id,awarded_at FROM student_badges WHERE student_id=" + STUDENT),
        Map.entry("streaks", "SELECT current_streak,best_streak,last_learning_date FROM daily_streaks WHERE student_id=" + STUDENT),
        Map.entry("practice", "SELECT practice_type,activity_id,item_count,correct_count,created_at FROM practice_completions WHERE student_id=" + STUDENT),
        Map.entry("mistakes", "SELECT mistake_source,your_answer,wrong_count,last_wrong_at FROM learning_mistakes WHERE student_id=" + STUDENT),
        Map.entry("quizzes", "SELECT id,quiz_id,score,max_score,submitted,completed_at FROM quiz_attempts WHERE student_id=" + STUDENT),
        Map.entry("answers", "SELECT a.quiz_attempt_id,a.question_id,a.answer_text,a.selected_option_id,a.correct FROM quiz_attempt_answers a JOIN quiz_attempts q ON q.id=a.quiz_attempt_id WHERE q.student_id=" + STUDENT),
        Map.entry("chat", "SELECT m.created_at,m.sender_role,m.message_text FROM ai_chat_messages m JOIN ai_chat_sessions s ON s.id=m.session_id WHERE s.user_id=? ORDER BY m.id"),
        Map.entry("checks", "SELECT check_type,target_text,score,headline,feedback,tips,created_at FROM ai_practice_checks WHERE deleted_at IS NULL AND student_user_id=?"),
        Map.entry("memory", "SELECT note_text,created_at FROM xiaomei_memory_notes WHERE forgotten_at IS NULL AND student_user_id=?"),
        Map.entry("reports", "SELECT created_at,status,reason_category,feature_key,description FROM ai_response_reports WHERE student_user_id=?"),
        Map.entry("support", "SELECT r.request_number,r.subject,m.created_at,m.body FROM support_requests r JOIN support_messages m ON m.request_id=r.id WHERE m.from_support=0 AND m.author_user_id=r.requester_user_id AND r.requester_user_id=?"),
        Map.entry("choices", "SELECT purpose,policy_version,allowed,changed_at FROM privacy_choices WHERE user_id=?"),
        Map.entry("history", "SELECT purpose,policy_version,decision,language_code,recorded_at FROM privacy_events WHERE user_id=? ORDER BY id")
    );

    // The account lock serialises exports. Count accepted requests after competing commits become visible.
    @Transactional(timeout = 20, isolation = org.springframework.transaction.annotation.Isolation.READ_COMMITTED)
    public Map<String, List<Map<String, Object>>> download(SecurityUserDetails principal, String password, String ip) {
        User owner = auth.requireCurrentPassword(principal, password, ip);
        if (db.queryForObject("""
                SELECT COUNT(*) FROM privacy_events WHERE user_id=? AND purpose='EXPORT'
                AND recorded_at > UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE
                """, Long.class, owner.getId()) >= 3) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Please wait before exporting again.");
        }
        var data = new LinkedHashMap<String, List<Map<String, Object>>>();
        for (var entry : SECTIONS.entrySet()) {
            var rows = db.queryForList(entry.getValue() + " LIMIT 2001", owner.getId());
            if (rows.size() > 2000) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Request a large export through Help.");
            }
            data.put(entry.getKey(), rows);
        }
        ledger.record(owner, "EXPORT", "GENERATED", LanguageCodes.normalizeOrDefault(owner.getPreferredLanguage()));
        return data;
    }
}
