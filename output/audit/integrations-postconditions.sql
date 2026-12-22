-- Read only. Run after the three optional E2E specs together on ai_chinese_learning_e2e.
SELECT 'Deleted mail test learner' AS outcome, COUNT(*) AS observed, 1 AS expected
FROM users WHERE deleted_at IS NOT NULL AND NOT active
UNION ALL
SELECT 'Invitation accepted once', COUNT(*), 1 FROM admin_invites
WHERE accepted_at IS NOT NULL AND cancelled_at IS NULL AND email LIKE 'invited.%@example.test'
UNION ALL
SELECT 'Visitor response accepted by local SMTP receiver', COUNT(*), 1
FROM support_messages m JOIN support_requests r ON r.id=m.request_id
WHERE r.requester_email LIKE 'visitor.%@example.test' AND m.from_support AND m.delivery_status='ACCEPTED'
UNION ALL
SELECT 'Report retains prompt, response and decision after chat clear', COUNT(*), 1
FROM ai_response_reports WHERE description LIKE 'Please include the pronunciation%' AND status='RESOLVED'
AND prompt_snapshot LIKE '%morning%' AND ai_response_snapshot LIKE '%morning%' AND reviewer_note IS NOT NULL
UNION ALL
SELECT 'Saved messages after history clear', COUNT(*), 0
FROM ai_chat_messages m JOIN ai_chat_sessions s ON s.id=m.session_id JOIN users u ON u.id=s.user_id
WHERE u.email='student@fyp.local'
UNION ALL
SELECT 'Xiaomei note restored once after Forget and Undo', COUNT(*), 1
FROM xiaomei_memory_notes n JOIN users u ON u.id=n.student_user_id
WHERE u.email='student@fyp.local' AND n.note_text='I drink tea.' AND n.forgotten_at IS NULL
UNION ALL
SELECT 'Workspace test user retains learner role only', COUNT(*), 1 FROM users u
WHERE u.display_name='Workspace Learner' AND u.active
AND (SELECT COUNT(*) FROM user_roles WHERE user_id=u.id)=1
AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON ur.role_id=r.id WHERE ur.user_id=u.id AND r.name='STUDENT')
UNION ALL
SELECT 'Restored synthetic handwriting score stored once', COUNT(*), 1
FROM ai_practice_checks p JOIN users u ON u.id=p.student_user_id
WHERE u.email='student@fyp.local' AND p.score=88 AND p.check_type='HANDWRITING' AND p.deleted_at IS NULL
AND p.lesson_id IS NULL AND p.headline='Check the proportions'
UNION ALL
SELECT 'Lost chat report receipt results in one dismissed report', COUNT(*), 1
FROM ai_response_reports WHERE feature_key='CHAT_TUTOR'
AND description='Please explain this response in shorter sentences.'
AND status='DISMISSED' AND reason_category='UNCLEAR_EXPLANATION'
AND reviewer_note='No action required after reviewing the saved question.'
UNION ALL
SELECT 'Learner handwriting score report awaits review', COUNT(*), 1
FROM ai_response_reports WHERE feature_key='PRACTICE_CHECK'
AND description='Can you explain this handwriting score?' AND status='PENDING_REVIEW'
AND reason_category='SCORE_SEEMS_WRONG'
UNION ALL
SELECT 'Restored lesson handwriting score stored once', COUNT(*), 1
FROM ai_practice_checks p JOIN users u ON u.id=p.student_user_id
WHERE u.email='student@fyp.local' AND p.score=88 AND p.check_type='HANDWRITING' AND p.deleted_at IS NULL
AND p.lesson_id=1 AND p.headline='Check the proportions'
UNION ALL
SELECT 'Discard after a lost receipt keeps one saved question for review', COUNT(*), 1
FROM course_packages c JOIN learning_modules m ON m.course_package_id=c.id
JOIN lessons l ON l.module_id=m.id JOIN quizzes q ON q.lesson_id=l.id
JOIN quiz_questions qq ON qq.quiz_id=q.id
WHERE c.title='Recovering a quiz draft' AND l.title='Hello at school' AND l.content_status='DRAFT' AND qq.ai_draft
UNION ALL
SELECT 'Kept AI question in a private lesson', COUNT(*), 1
FROM course_packages c JOIN learning_modules m ON m.course_package_id=c.id
JOIN lessons l ON l.module_id=m.id JOIN quizzes q ON q.lesson_id=l.id
JOIN quiz_questions qq ON qq.quiz_id=q.id
WHERE c.title='Greetings workshop' AND l.title='Saying hello' AND l.content_status='DRAFT' AND NOT qq.ai_draft
UNION ALL
SELECT 'Four completed turns for the thread reader', COUNT(*), 4
FROM ai_usage_logs a JOIN users u ON u.id=a.user_id
WHERE u.email LIKE 'e2e.thread-reader.%@example.test' AND a.feature_key='CHAT_TUTOR' AND a.status='SUCCESS'
UNION ALL
SELECT 'Clearing the conversation removes the thread reader messages', COUNT(*), 0
FROM ai_chat_messages m JOIN ai_chat_sessions s ON s.id=m.session_id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.thread-reader.%@example.test';
