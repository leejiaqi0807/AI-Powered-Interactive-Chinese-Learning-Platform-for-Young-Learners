-- Read-only checks for ai_chinese_learning_e2e AFTER the complete desktop suite.
-- Expect six practice types, then zero mismatches for each relation in this demo scenario.
SELECT practice_type, COUNT(*) AS completions
FROM practice_completions GROUP BY practice_type ORDER BY practice_type;

-- Before stable keys were saved, listening and typing used their zero-based position.
WITH payload_keys AS (
    SELECT 'LISTENING' AS kind, l.id AS set_id, COALESCE(q.item_key, CAST(q.pos - 1 AS CHAR)) AS item_key
    FROM listening_exercises l
    JOIN JSON_TABLE(l.question_payload, '$.questions[*]'
        COLUMNS (pos FOR ORDINALITY, item_key VARCHAR(255) PATH '$.key')) q
    UNION ALL
    SELECT 'TYPING', t.id, COALESCE(q.item_key, CAST(q.pos - 1 AS CHAR))
    FROM typing_exercises t
    JOIN JSON_TABLE(t.word_payload, '$.words[*]'
        COLUMNS (pos FOR ORDINALITY, item_key VARCHAR(255) PATH '$.key')) q
)
SELECT 'Learners missing profiles' AS check_name, COUNT(*) AS mismatches
FROM users u
JOIN user_roles ur ON ur.user_id = u.id
JOIN roles r ON r.id = ur.role_id
LEFT JOIN student_profiles p ON p.user_id = u.id
WHERE u.active AND r.name = 'STUDENT' AND p.id IS NULL
UNION ALL
SELECT 'Multiple current confirmed plans', COUNT(*) FROM (
    SELECT student_id FROM learning_plans WHERE active AND confirmed GROUP BY student_id HAVING COUNT(*) > 1
) plans
UNION ALL
SELECT 'Reversed plan step weeks', COUNT(*) FROM learning_plan_steps WHERE week_from > week_to
UNION ALL
SELECT 'Picked classes missing from their plan', COUNT(*) FROM learning_plans p
WHERE p.picked_class_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM learning_plan_steps s
    WHERE s.plan_id = p.id AND s.step_kind = 'CLASS' AND s.ref_id = p.picked_class_id
)
UNION ALL
SELECT 'Streaks inconsistent with learning dates', COUNT(*) FROM daily_streaks
WHERE (current_streak > 0) <> (last_learning_date IS NOT NULL)
UNION ALL
SELECT 'XP totals vs ledger', COUNT(*) FROM student_profiles s
WHERE s.total_points <> COALESCE((
    SELECT SUM(p.points_delta) FROM points_transactions p WHERE p.student_id = s.id
), 0)
UNION ALL
SELECT 'Duplicate XP keys', COUNT(*) FROM (
    SELECT student_id, source_key FROM points_transactions WHERE source_key IS NOT NULL
    GROUP BY student_id, source_key HAVING COUNT(*) > 1
) duplicate_keys
UNION ALL
SELECT 'Invalid practice counts', COUNT(*) FROM practice_completions
WHERE correct_count < 0 OR correct_count > item_count OR item_count < 1
UNION ALL
SELECT 'Invalid error counts', COUNT(*) FROM learning_mistakes WHERE wrong_count < 1
UNION ALL
SELECT 'Duplicate exercise keys', COUNT(*) FROM (
    SELECT kind, set_id, item_key FROM payload_keys GROUP BY kind, set_id, item_key HAVING COUNT(*) > 1
) duplicate_items
UNION ALL
SELECT 'Unusable exercise keys', COUNT(*) FROM payload_keys WHERE CHAR_LENGTH(TRIM(item_key)) NOT BETWEEN 1 AND 40
UNION ALL
SELECT 'Duplicate class memberships', COUNT(*) FROM (
    SELECT student_id, course_package_id FROM class_enrolments
    GROUP BY student_id, course_package_id HAVING COUNT(*) > 1
) memberships
UNION ALL
SELECT 'Class activity completions', COUNT(*) FROM class_activity_completions
WHERE times_completed < 1 OR completed_at IS NULL
UNION ALL
SELECT 'Lesson completion timestamps', COUNT(*) FROM lesson_progress WHERE completed <> (completed_at IS NOT NULL)
UNION ALL
SELECT 'Quiz completion or score bounds', COUNT(*) FROM quiz_attempts
WHERE submitted <> (completed_at IS NOT NULL) OR submitted <> (score IS NOT NULL)
   OR submitted <> (max_score IS NOT NULL) OR score < 0 OR score > max_score
UNION ALL
SELECT 'Question or option belongs to another record', COUNT(*)
FROM quiz_attempt_answers a
JOIN quiz_attempts s ON a.quiz_attempt_id = s.id
JOIN quiz_questions q ON q.id = a.question_id
LEFT JOIN quiz_options o ON a.selected_option_id = o.id
WHERE q.quiz_id <> s.quiz_id OR o.question_id <> q.id
UNION ALL
SELECT 'Submitted scores vs answers', COUNT(*) FROM quiz_attempts s
WHERE s.submitted AND s.score <> (
    SELECT COALESCE(SUM(IF(a.correct, q.points, 0)), 0)
    FROM quiz_attempt_answers a JOIN quiz_questions q ON q.id = a.question_id
    WHERE a.quiz_attempt_id = s.id
)
UNION ALL
SELECT 'Quiz maximum vs question points', COUNT(*) FROM quiz_attempts s
WHERE s.submitted AND s.max_score <> (
    SELECT COALESCE(SUM(points), 0) FROM quiz_questions q WHERE q.quiz_id = s.quiz_id
)
UNION ALL
SELECT 'Duplicate open attempts', COUNT(*) FROM (
    SELECT student_id, quiz_id FROM quiz_attempts WHERE NOT submitted GROUP BY student_id, quiz_id HAVING COUNT(*) > 1
) attempts
UNION ALL
SELECT 'Notification read timestamps', COUNT(*) FROM notifications
WHERE (notification_status = 'READ') <> (read_at IS NOT NULL)
UNION ALL
SELECT 'AI report review timestamps', COUNT(*) FROM ai_response_reports
WHERE (status = 'PENDING_REVIEW') <> (reviewed_at IS NULL)
UNION ALL
SELECT 'AI report decisions vs reviewer and note', COUNT(*) FROM ai_response_reports
WHERE (status = 'PENDING_REVIEW') <> (reviewer_user_id IS NULL)
   OR (status = 'PENDING_REVIEW') <> (reviewer_note IS NULL)
   OR TRIM(reviewer_note) = ''
UNION ALL
SELECT 'Support requests missing messages', COUNT(*) FROM support_requests r
WHERE NOT EXISTS (SELECT 1 FROM support_messages WHERE request_id = r.id)
UNION ALL
SELECT 'Support resolution timestamps', COUNT(*) FROM support_requests
WHERE (request_status = 'SOLVED') <> (solved_at IS NOT NULL)
UNION ALL
SELECT 'Support closure and follow-up state', COUNT(*) FROM support_requests
WHERE (request_status = 'SOLVED') <> (closed_by IS NOT NULL)
   OR (request_status = 'ANSWERED') <> (closes_at IS NOT NULL)
UNION ALL
SELECT 'Deleted accounts still active', COUNT(*) FROM users WHERE deleted_at IS NOT NULL AND active
UNION ALL
SELECT 'Inactive accounts with live refresh tokens', COUNT(*)
FROM refresh_tokens t JOIN users u ON u.id = t.user_id
WHERE NOT u.active AND t.revoked_at IS NULL AND t.rotated_at IS NULL AND t.expires_at > NOW()
UNION ALL
SELECT 'Multiple pending email changes', COUNT(*) FROM (
    SELECT user_id FROM email_change_tokens WHERE used_at IS NULL AND expires_at > NOW()
    GROUP BY user_id HAVING COUNT(*) > 1
) pending
UNION ALL
SELECT 'Accepted invitations also cancelled', COUNT(*) FROM admin_invites
WHERE accepted_at IS NOT NULL AND cancelled_at IS NOT NULL
UNION ALL
SELECT 'Setup status vs confirmed plan', COUNT(*) FROM student_profiles s
WHERE (s.plan_setup_state = 'COMPLETED') <> EXISTS (
    SELECT 1 FROM learning_plans p WHERE p.student_id = s.id AND p.active AND p.confirmed
)
UNION ALL
SELECT 'Revision clears before latest miss', COUNT(*) FROM learning_mistakes
WHERE cleared_at < last_wrong_at
UNION ALL
SELECT 'Class archive dates', COUNT(*) FROM course_packages
WHERE (content_status = 'ARCHIVED') <> (archived_at IS NOT NULL)
UNION ALL
SELECT 'Multiple open lesson revisions', COUNT(*) FROM (
    SELECT revision_of_lesson_id FROM lessons WHERE revision_of_lesson_id IS NOT NULL
    GROUP BY revision_of_lesson_id HAVING COUNT(*) > 1
) revisions
UNION ALL
SELECT 'Unpaired saved chat turns', COUNT(*) FROM (
    SELECT session_id FROM ai_chat_messages GROUP BY session_id
    HAVING SUM(sender_role = 'USER') <> SUM(sender_role = 'ASSISTANT')
) sessions
UNION ALL
SELECT 'Support requests with duplicate numbers', COUNT(*) FROM (
    SELECT request_number FROM support_requests GROUP BY request_number HAVING COUNT(*) > 1
) requests
UNION ALL
SELECT 'Committed operation receipts without a result', COUNT(*) FROM operation_receipts
WHERE result_json IS NULL;
