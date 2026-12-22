-- Read only. Run on ai_chinese_learning_e2e immediately after the full standard suite.
SELECT 'Withdrawn set restored as a draft and edited' AS outcome, COUNT(*) AS observed, 1 AS expected
FROM flashcards WHERE title = 'One word, two meanings (edited)' AND content_status = 'DRAFT'
UNION ALL
SELECT 'Cleared practice items for Revision Learner', COUNT(*), 1
FROM learning_mistakes m JOIN student_profiles s ON m.student_id = s.id JOIN users u ON u.id = s.user_id
WHERE u.display_name = 'Revision Learner' AND m.cleared_at IS NOT NULL AND m.mistake_source = 'PRACTICE'
UNION ALL
SELECT 'Revision reward transactions for Revision Learner', COUNT(*), 1
FROM points_transactions t JOIN student_profiles s ON t.student_id = s.id JOIN users u ON u.id = s.user_id
WHERE u.display_name = 'Revision Learner' AND t.source_type = 'MISTAKES_REVIEW' AND t.points_delta = 10
UNION ALL
SELECT 'Returning Learner active with original profile after session changes', COUNT(*), 1
FROM student_profiles s JOIN users u ON s.user_id = u.id
WHERE u.display_name = 'Returning Learner' AND u.active AND u.session_version >= 2
UNION ALL
SELECT 'Typing ticket closed by learner after three messages', COUNT(*), 1
FROM support_requests r WHERE r.subject = 'Help with a typing exercise' AND r.request_status = 'SOLVED'
AND r.closed_by = 'REQUESTER' AND (SELECT COUNT(*) FROM support_messages m WHERE m.request_id = r.id) = 3
UNION ALL
SELECT 'Published lesson contains final revision', COUNT(*), 1
FROM lessons WHERE id = 1 AND content_status = 'PUBLISHED' AND title = 'Meeting Classmates on campus'
UNION ALL
SELECT 'Distinct completed activity types on lesson 1', COUNT(DISTINCT activity_type), 3
FROM class_activity_completions WHERE student_id = 1 AND lesson_id = 1
UNION ALL
SELECT 'Historical attempt 8 still scores 6 of 10', COUNT(*), 1
FROM quiz_attempts WHERE id = 8 AND quiz_id = 1 AND student_id = 1 AND submitted AND score = 6 AND max_score = 10
UNION ALL
SELECT 'Learner daily goal persisted', COUNT(*), 1 FROM student_profiles WHERE id = 1 AND daily_goal_xp = 10
UNION ALL
SELECT 'Published WebM is active and marked watched', COUNT(*), 1
FROM recorded_lesson_videos v JOIN video_progress p ON p.recorded_video_id = v.id
WHERE v.lesson_id = 1 AND v.title = 'Playback' AND v.active AND v.uploaded_file_id IS NOT NULL
AND p.student_id = 1 AND p.completed
UNION ALL
SELECT 'Published lessons visible in the newly joined class', COUNT(*), 4
FROM course_packages c JOIN learning_modules m ON m.course_package_id = c.id
JOIN lessons l ON l.module_id = m.id JOIN class_enrolments e ON e.course_package_id = c.id
WHERE c.title = 'Mandarin in the morning' AND c.content_status = 'PUBLISHED'
AND e.student_id = 1 AND l.content_status = 'PUBLISHED'
UNION ALL
SELECT 'Discarded attempts remaining in the new class', COUNT(*), 0
FROM course_packages c JOIN learning_modules m ON m.course_package_id = c.id
JOIN lessons l ON l.module_id = m.id JOIN quizzes q ON q.lesson_id = l.id
JOIN quiz_attempts a ON a.quiz_id = q.id
WHERE c.title = 'Mandarin in the morning' AND a.student_id = 1;
