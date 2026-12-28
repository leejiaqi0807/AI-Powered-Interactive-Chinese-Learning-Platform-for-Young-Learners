-- Read-only checks on the disposable Playwright database after the last test of each configuration.
-- Zero rows in conflict is required for each rule. Empty tables are not evidence of exercising a workflow.
WITH lesson_activities AS (
  SELECT id, lesson_id, 'FLASHCARDS' AS kind, content_status FROM flashcards WHERE lesson_id IS NOT NULL
  UNION ALL SELECT id, lesson_id, 'TRACING', content_status FROM tracing_exercises WHERE lesson_id IS NOT NULL
  UNION ALL SELECT id, lesson_id, 'MATCHING', content_status FROM matching_games WHERE lesson_id IS NOT NULL
)
SELECT 'role_assignment' AS rule_name, COUNT(*) AS conflicts
FROM users u WHERE NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id)
UNION ALL
SELECT 'student_profile', COUNT(*) FROM user_roles ur
JOIN roles r ON r.id=ur.role_id AND r.name='STUDENT'
LEFT JOIN student_profiles p ON p.user_id=ur.user_id WHERE p.id IS NULL
UNION ALL
SELECT 'removed_account', COUNT(*) FROM users u
WHERE u.deleted_at IS NOT NULL AND (u.active OR u.display_name <> 'Deleted account'
  OR EXISTS (SELECT 1 FROM refresh_tokens t WHERE t.user_id=u.id AND t.revoked_at IS NULL)
  OR EXISTS (SELECT 1 FROM ai_chat_sessions c WHERE c.user_id=u.id)
  OR EXISTS (SELECT 1 FROM ai_practice_checks c WHERE c.student_user_id=u.id)
  OR EXISTS (SELECT 1 FROM xiaomei_memory_notes n WHERE n.student_user_id=u.id)
  OR EXISTS (SELECT 1 FROM notifications n WHERE n.user_id=u.id)
  OR EXISTS (SELECT 1 FROM support_requests s WHERE s.requester_user_id=u.id)
  OR EXISTS (SELECT 1 FROM email_confirmation_tokens c WHERE c.user_id=u.id)
  OR EXISTS (SELECT 1 FROM email_change_tokens c WHERE c.user_id=u.id))
UNION ALL
SELECT 'disabled_sessions', COUNT(*) FROM users u JOIN refresh_tokens t ON t.user_id=u.id
WHERE NOT u.active AND t.revoked_at IS NULL
UNION ALL
SELECT 'accepted_invites', COUNT(*) FROM admin_invites
WHERE accepted_at IS NOT NULL AND (cancelled_at IS NOT NULL OR accepted_at>expires_at)
UNION ALL
SELECT 'xp_ledger', COUNT(*) FROM student_profiles p
WHERE total_points <> COALESCE((SELECT SUM(t.points_delta) FROM points_transactions t WHERE t.student_id=p.id),0)
UNION ALL
SELECT 'streak_bounds', COUNT(*) FROM daily_streaks WHERE best_streak<current_streak OR current_streak<0
UNION ALL
SELECT 'plan_selection', COUNT(*) FROM student_profiles p
WHERE (SELECT COUNT(*) FROM learning_plans pl WHERE pl.student_id=p.id AND pl.active) <> (p.plan_setup_state='COMPLETED')
UNION ALL
SELECT 'confirmed_plan', COUNT(*) FROM learning_plans p
WHERE p.active AND (NOT p.confirmed OR p.starts_on IS NULL OR p.content_weeks>p.total_weeks)
UNION ALL
SELECT 'level_check_key', COUNT(*) FROM level_check_questions q
WHERE q.publish_status='PUBLISHED' AND
  (SELECT COUNT(*) FROM level_check_options o WHERE o.question_id=q.id AND o.correct)<>1
UNION ALL
SELECT 'level_check_counts', COUNT(*) FROM level_check_questions WHERE correct_count>answered_count
UNION ALL
SELECT 'learning_path_completions', COUNT(*) FROM learn_lesson_completions
WHERE attempts<1 OR best_accuracy NOT BETWEEN 0 AND 100 OR first_completed_at>last_completed_at
UNION ALL
SELECT 'practice_scores', COUNT(*) FROM practice_completions
WHERE correct_count NOT BETWEEN 0 AND item_count OR item_count<1
UNION ALL
SELECT 'revision_history', COUNT(*) FROM learning_mistakes WHERE wrong_count<1 OR cleared_at<last_wrong_at
UNION ALL
SELECT 'published_class_size', COUNT(*) FROM course_packages c
WHERE c.content_status='PUBLISHED' AND (SELECT COUNT(*) FROM learning_modules m JOIN lessons l ON l.module_id=m.id
  WHERE m.course_package_id=c.id AND l.content_status='PUBLISHED') NOT BETWEEN 1 AND 6
UNION ALL
SELECT 'private_revisions', COUNT(*) FROM lessons l JOIN lessons original ON original.id=l.revision_of_lesson_id
WHERE l.content_status='PUBLISHED' OR l.module_id<>original.module_id
UNION ALL
SELECT 'live_lesson_material', COUNT(*) FROM lessons l
WHERE l.content_status='PUBLISHED' AND
 (NOT EXISTS (SELECT 1 FROM recorded_lesson_videos v WHERE v.lesson_id=l.id AND v.active)
  OR NOT EXISTS (SELECT 1 FROM lesson_key_phrases p WHERE p.lesson_id=l.id)
  OR NOT EXISTS (SELECT 1 FROM quizzes q WHERE q.lesson_id=l.id AND q.content_status='PUBLISHED'))
UNION ALL
SELECT 'lesson_video_source', COUNT(*) FROM recorded_lesson_videos v
WHERE v.active AND ((v.uploaded_file_id IS NULL)=(v.external_video_url IS NULL)
  OR (v.source_type='UPLOADED_FILE')<>(v.uploaded_file_id IS NOT NULL))
UNION ALL
SELECT 'unused_attachments', COUNT(*) FROM uploaded_files f
WHERE NOT EXISTS (SELECT 1 FROM support_messages m WHERE m.attachment_file_id=f.id)
  AND NOT EXISTS (SELECT 1 FROM recorded_lesson_videos v WHERE v.uploaded_file_id=f.id)
UNION ALL
SELECT 'lesson_completion_time', COUNT(*) FROM lesson_progress WHERE completed<>(completed_at IS NOT NULL)
UNION ALL
SELECT 'published_quiz', COUNT(*) FROM quizzes q WHERE q.content_status='PUBLISHED'
  AND ((SELECT COUNT(*) FROM quiz_questions i WHERE i.quiz_id=q.id)<>5
    OR EXISTS (SELECT 1 FROM quiz_questions i WHERE i.quiz_id=q.id AND i.ai_draft))
UNION ALL
SELECT 'attempt_state', COUNT(*) FROM quiz_attempts WHERE submitted<>(completed_at IS NOT NULL)
  OR score<0 OR score>max_score
UNION ALL
SELECT 'one_open_attempt', COUNT(*) FROM
  (SELECT student_id,quiz_id FROM quiz_attempts WHERE NOT submitted GROUP BY student_id,quiz_id HAVING COUNT(*)>1) d
UNION ALL
SELECT 'answer_references', COUNT(*) FROM quiz_attempt_answers a JOIN quiz_attempts t ON t.id=a.quiz_attempt_id
JOIN quiz_questions q ON q.id=a.question_id LEFT JOIN quiz_options o ON o.id=a.selected_option_id
WHERE q.quiz_id<>t.quiz_id OR o.question_id<>q.id
UNION ALL
SELECT 'submitted_score', COUNT(*) FROM quiz_attempts t WHERE t.submitted AND
 (t.score<>(SELECT COALESCE(SUM(IF(a.correct,q.points,0)),0) FROM quiz_attempt_answers a
            JOIN quiz_questions q ON q.id=a.question_id WHERE a.quiz_attempt_id=t.id)
  OR t.max_score<>(SELECT SUM(q.points) FROM quiz_questions q WHERE q.quiz_id=t.quiz_id)
  OR (SELECT COUNT(*) FROM quiz_attempt_answers a WHERE a.quiz_attempt_id=t.id)
     <>(SELECT COUNT(*) FROM quiz_questions q WHERE q.quiz_id=t.quiz_id))
UNION ALL
SELECT 'report_review', COUNT(*) FROM ai_response_reports r
WHERE (r.status='PENDING_REVIEW')<>(r.reviewed_at IS NULL) OR (r.reviewed_at IS NULL)<>(r.reviewer_user_id IS NULL)
UNION ALL
SELECT 'ticket_lifecycle', COUNT(*) FROM support_requests r
WHERE (r.request_status='SOLVED')<>(r.solved_at IS NOT NULL) OR (r.closed_by IS NULL)<>(r.solved_at IS NULL)
 OR (r.request_status='OPEN' AND r.waiting_since IS NULL)
 OR (r.request_status='ANSWERED' AND (r.closes_at IS NULL OR r.last_support_reply_at IS NULL))
 OR NOT EXISTS (SELECT 1 FROM support_messages m WHERE m.request_id=r.id)
UNION ALL
SELECT 'ticket_author', COUNT(*) FROM support_messages m JOIN support_requests r ON r.id=m.request_id
WHERE (m.from_support AND m.author_user_id IS NULL)
   OR (NOT m.from_support AND NOT (m.author_user_id <=> r.requester_user_id))
UNION ALL
SELECT 'notification_read_time', COUNT(*) FROM notifications WHERE (notification_status='READ')<>(read_at IS NOT NULL)
UNION ALL
SELECT 'notification_read_undo', COUNT(*) FROM notifications WHERE read_undoable AND (notification_status<>'READ' OR read_at IS NULL)
UNION ALL
SELECT 'notification_target', COUNT(*) FROM notifications n
WHERE (n.target_type='SupportRequest' AND NOT EXISTS (SELECT 1 FROM support_requests r WHERE r.id=n.target_id))
   OR (n.target_type='AI_RESPONSE_REPORT' AND NOT EXISTS (SELECT 1 FROM ai_response_reports r WHERE r.id=n.target_id))
UNION ALL
SELECT 'pending_admin_notice', COUNT(*) FROM notifications n
WHERE (n.notification_status='UNREAD' OR n.read_undoable) AND n.target_path LIKE '/admin/%' AND (
 (n.target_type='SupportRequest' AND NOT EXISTS (SELECT 1 FROM support_requests r
    WHERE r.id=n.target_id AND r.request_status='OPEN' AND r.waiting_since<=n.created_at))
 OR (n.target_type='AI_RESPONSE_REPORT' AND NOT EXISTS (SELECT 1 FROM ai_response_reports a
    WHERE a.id=n.target_id AND a.status='PENDING_REVIEW')))
UNION ALL
SELECT 'withdrawn_practice_notice', COUNT(*) FROM notifications n
WHERE (n.notification_status='UNREAD' OR n.read_undoable) AND n.notification_type='NEW_PRACTICE_SET'
AND NOT EXISTS (
  SELECT 1 FROM (
    SELECT 'PRACTICE_FLASHCARDS' AS kind,id FROM flashcards WHERE lesson_id IS NULL AND content_status='PUBLISHED'
    UNION ALL SELECT 'PRACTICE_MATCHING',id FROM matching_games WHERE lesson_id IS NULL AND content_status='PUBLISHED'
    UNION ALL SELECT 'PRACTICE_TRACING',id FROM tracing_exercises WHERE lesson_id IS NULL AND content_status='PUBLISHED'
    UNION ALL SELECT 'PRACTICE_LISTENING',id FROM listening_exercises WHERE content_status='PUBLISHED'
    UNION ALL SELECT 'PRACTICE_DRAG_DROP',id FROM drag_drop_activities WHERE content_status='PUBLISHED'
    UNION ALL SELECT 'PRACTICE_TYPING',id FROM typing_exercises WHERE content_status='PUBLISHED'
  ) s WHERE s.kind=n.target_type AND s.id=n.target_id)
UNION ALL
SELECT 'lesson_steps_and_result', COUNT(*) FROM lesson_progress lp JOIN lessons l ON l.id=lp.lesson_id
WHERE l.content_status='PUBLISHED' AND lp.completed <> (
  EXISTS (SELECT 1 FROM quizzes q JOIN quiz_attempts t ON t.quiz_id=q.id
          WHERE q.lesson_id=l.id AND q.content_status='PUBLISHED' AND t.student_id=lp.student_id AND t.submitted)
  AND NOT EXISTS (
    SELECT 1 FROM lesson_activities a
    WHERE a.lesson_id=l.id AND a.content_status='PUBLISHED' AND NOT EXISTS (
      SELECT 1 FROM class_activity_completions c WHERE c.student_id=lp.student_id AND c.lesson_id=a.lesson_id
        AND c.activity_type=a.kind AND c.activity_id=a.id AND c.times_completed>=1)))
UNION ALL
SELECT 'activity_owner', COUNT(*) FROM class_activity_completions c
WHERE NOT EXISTS (
  SELECT 1 FROM lesson_activities a WHERE a.kind=c.activity_type AND a.id=c.activity_id AND a.lesson_id=c.lesson_id)
UNION ALL
SELECT 'submitted_lesson_progress', COUNT(*) FROM quiz_attempts t JOIN quizzes q ON q.id=t.quiz_id
WHERE t.submitted AND q.content_status='PUBLISHED' AND NOT EXISTS
 (SELECT 1 FROM lesson_progress p WHERE p.student_id=t.student_id AND p.lesson_id=q.lesson_id)
UNION ALL
SELECT 'plan_sequence', COUNT(*) FROM (
 SELECT plan_id FROM learning_plan_steps GROUP BY plan_id
 HAVING MIN(position)<>1 OR MAX(position)<>COUNT(*) OR MIN(week_from)<1 OR MIN(week_to-week_from)<0
) bad_plan
UNION ALL
SELECT 'plan_references', COUNT(*) FROM learning_plan_steps s JOIN learning_plans p ON p.id=s.plan_id
WHERE p.active AND ((s.step_kind='CLASS' AND NOT EXISTS (SELECT 1 FROM course_packages c WHERE c.id=s.ref_id))
 OR (s.step_kind='LEARN_UNIT' AND NOT EXISTS (SELECT 1 FROM learn_units u WHERE u.id=s.ref_id)))
UNION ALL
SELECT 'notice_recipient', COUNT(*) FROM notifications n
LEFT JOIN support_requests r ON n.target_type='SupportRequest' AND r.id=n.target_id
LEFT JOIN ai_response_reports a ON n.target_type='AI_RESPONSE_REPORT' AND a.id=n.target_id
WHERE (n.target_path LIKE '/admin/%' AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles z ON z.id=ur.role_id
  WHERE z.name='ADMIN' AND ur.user_id=n.user_id))
 OR (r.id IS NOT NULL AND n.target_path LIKE '/student/%' AND
   (NOT (n.user_id <=> r.requester_user_id) OR n.target_path<>CONCAT('/student/support?request=',r.request_number)))
 OR (r.id IS NOT NULL AND n.target_path LIKE '/admin/%' AND n.target_path<>CONCAT('/admin/support?request=',r.id))
 OR (a.id IS NOT NULL AND n.notification_type='AI_REPORT_REVIEW' AND n.user_id<>a.student_user_id)
UNION ALL
SELECT 'removed_text', COUNT(*) FROM users u WHERE u.deleted_at IS NOT NULL AND
 (EXISTS (SELECT 1 FROM password_reset_tokens t WHERE t.user_id=u.id AND t.used_at IS NULL)
  OR EXISTS (SELECT 1 FROM ai_response_reports a WHERE a.student_user_id=u.id AND a.feature_key='LEARNING_PLAN')
  OR EXISTS (SELECT 1 FROM learning_plans l JOIN student_profiles s ON l.student_id=s.id
    WHERE s.user_id=u.id AND COALESCE(l.goal_text,l.reason_text,l.goal_title,l.goal_summary,l.work_on,l.outcomes,l.milestone_text) IS NOT NULL))
UNION ALL
SELECT 'lesson_activities', COUNT(*) FROM lessons l WHERE l.content_status='PUBLISHED' AND
 ((SELECT COUNT(*) FROM flashcards f WHERE f.lesson_id=l.id AND f.content_status='PUBLISHED' AND f.xp_reward=0)<>1
  OR (SELECT COUNT(*) FROM tracing_exercises t WHERE t.lesson_id=l.id AND t.content_status='PUBLISHED' AND t.xp_reward=0)<>1
  OR (SELECT COUNT(*) FROM matching_games m WHERE m.lesson_id=l.id AND m.content_status='PUBLISHED' AND m.xp_reward=0)<>1)
UNION ALL
SELECT 'published_pinyin', COUNT(*) FROM lessons l WHERE l.content_status='PUBLISHED' AND
 (EXISTS (SELECT 1 FROM lesson_key_phrases p WHERE p.lesson_id=l.id AND NULLIF(TRIM(p.pinyin),'') IS NULL)
  OR EXISTS (SELECT 1 FROM flashcards f JOIN flashcard_items i ON i.flashcard_id=f.id
    WHERE f.lesson_id=l.id AND f.content_status='PUBLISHED' AND NULLIF(TRIM(i.pinyin),'') IS NULL)
  OR EXISTS (SELECT 1 FROM tracing_exercises t WHERE t.lesson_id=l.id AND t.content_status='PUBLISHED' AND NULLIF(TRIM(t.pinyin),'') IS NULL)
  OR EXISTS (SELECT 1 FROM matching_games m JOIN matching_game_items i ON i.matching_game_id=m.id
    WHERE m.lesson_id=l.id AND m.content_status='PUBLISHED' AND NULLIF(TRIM(i.pinyin),'') IS NULL))
UNION ALL
SELECT 'published_answers', COUNT(*) FROM quiz_questions i JOIN quizzes q ON q.id=i.quiz_id
WHERE q.content_status='PUBLISHED' AND (NULLIF(TRIM(i.correct_answer_text),'') IS NULL OR i.points<1
  OR (EXISTS (SELECT 1 FROM quiz_options o WHERE o.question_id=i.id)
      AND ((SELECT COUNT(*) FROM quiz_options o WHERE o.question_id=i.id AND o.correct_option)<>1
        OR (SELECT COUNT(*) FROM quiz_options o WHERE o.question_id=i.id)<2)))
UNION ALL
SELECT 'source_rewards', COUNT(*) FROM points_transactions
WHERE points_delta<=0 OR (source_type='DAILY_GOAL' AND points_delta<>5)
 OR ((source_type='MISTAKES_REVIEW' OR source_type LIKE 'LESSON_REVIEW#%') AND points_delta<>10)
UNION ALL
SELECT 'reward_duplicates', COUNT(*) FROM (
 SELECT student_id,source_type,source_id FROM points_transactions
 GROUP BY student_id,source_type,source_id HAVING COUNT(*)>1
) duplicate_sources
UNION ALL
SELECT 'review_daily_limit', COUNT(*) FROM (
 SELECT student_id,source_type FROM points_transactions WHERE source_type LIKE 'LESSON_REVIEW#%'
 GROUP BY student_id,source_type HAVING COUNT(*)>3
) excess_reviews
UNION ALL
SELECT 'badge_duplicates', COUNT(*) FROM (
 SELECT student_id,badge_id FROM student_badges GROUP BY student_id,badge_id HAVING COUNT(*)>1
) duplicate_badges
UNION ALL
SELECT 'plan_pick', COUNT(*) FROM learning_plans p WHERE p.picked_class_id IS NOT NULL AND
 NOT EXISTS (SELECT 1 FROM learning_plan_steps s WHERE s.plan_id=p.id AND s.step_kind='CLASS' AND s.ref_id=p.picked_class_id)
UNION ALL
SELECT 'plan_span', COUNT(*) FROM learning_plans
WHERE total_weeks NOT BETWEEN 1 AND 105 OR content_weeks<1 OR milestone_week NOT BETWEEN 1 AND total_weeks
UNION ALL
SELECT 'class_work', COUNT(*) FROM class_activity_completions a
WHERE a.completed_at IS NULL OR a.times_completed<1
UNION ALL
SELECT 'class_result', COUNT(*) FROM quiz_attempts
WHERE submitted<>(score IS NOT NULL) OR submitted<>(max_score IS NOT NULL)
UNION ALL
SELECT 'ticket_recipient', COUNT(*) FROM support_requests r WHERE
 (r.requester_role='VISITOR')<>(r.requester_user_id IS NULL)
 OR (r.request_status='ANSWERED' AND r.closes_at<=r.last_support_reply_at)
 OR (r.request_status<>'ANSWERED' AND r.closes_at IS NOT NULL)
UNION ALL
SELECT 'reported_decision', COUNT(*) FROM ai_response_reports r
WHERE r.reviewer_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM user_roles ur JOIN roles z ON z.id=ur.role_id
 WHERE ur.user_id=r.reviewer_user_id AND z.name='ADMIN');
