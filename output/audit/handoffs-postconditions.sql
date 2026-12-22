-- Additional postconditions after running all standard browser specs in sequence.
SELECT 'Published water tracing from filtered list' AS outcome, COUNT(*) AS observed, 1 AS expected
FROM tracing_exercises WHERE title='Writing the character for water' AND stroke_count=4
AND meaning='water' AND hsk_level=2 AND content_status='PUBLISHED'
UNION ALL
SELECT 'Published listening exercise', COUNT(*), 1 FROM listening_exercises
WHERE title='Tea at breakfast LISTENING' AND content_status='PUBLISHED'
UNION ALL
SELECT 'Published typing exercise', COUNT(*), 1 FROM typing_exercises
WHERE title='Tea at breakfast TYPING' AND content_status='PUBLISHED'
UNION ALL
SELECT 'Published drag and drop exercise', COUNT(*), 1 FROM drag_drop_activities
WHERE title='Tea at breakfast DRAG_DROP' AND content_status='PUBLISHED'
UNION ALL
SELECT 'Published matching exercise', COUNT(*), 1 FROM matching_games
WHERE title='Tea at breakfast MATCHING' AND content_status='PUBLISHED'
UNION ALL
SELECT 'Placement with nonempty audio and correct level', COUNT(*), 1 FROM level_check_questions
WHERE prompt='Which greeting did you hear?' AND skill='LISTENING' AND publish_status='PUBLISHED'
AND difficulty='HARD' AND mandarin_level='INTERMEDIATE' AND CHAR_LENGTH(audio_text)=3
UNION ALL
SELECT 'Two published quizzes with all ten distinct formats', COUNT(DISTINCT qq.question_type), 10
FROM quiz_questions qq JOIN quizzes q ON qq.quiz_id=q.id JOIN lessons l ON q.lesson_id=l.id
WHERE l.title IN ('Morning 1','Morning 6') AND l.content_status='PUBLISHED'
UNION ALL
SELECT 'Two full scores after learner submission', COUNT(*), 2 FROM quiz_attempts a
JOIN student_profiles s ON a.student_id=s.id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.question-types.%@example.test' AND a.submitted AND a.score=a.max_score AND a.max_score>0
UNION ALL
SELECT 'Single video report despite losing a receipt', COUNT(DISTINCT r.id), 1
FROM support_messages m JOIN support_requests r ON m.request_id=r.id
WHERE m.body LIKE '%Playback%' AND m.body LIKE '%Page: /student/classes/1/lessons/1%' AND NOT m.from_support
UNION ALL
SELECT 'One video response delivered', COUNT(*), 1 FROM support_messages m JOIN support_requests r ON m.request_id=r.id
WHERE m.from_support AND m.body='The recording is available again. Please retry playback.' AND r.request_status='ANSWERED'
UNION ALL
SELECT 'Diagnostic query marker omitted', COUNT(*), 0 FROM support_messages WHERE body LIKE '%private-marker%'
UNION ALL
SELECT 'Reactivated learner retained original ticket', COUNT(*), 1 FROM support_requests r
JOIN users u ON u.email=r.requester_email WHERE u.active AND u.email LIKE 'e2e.followup.%@example.test'
AND r.subject='I need help with my study plan'
UNION ALL
SELECT 'All available flashcards completed from empty revision', COUNT(DISTINCT p.activity_id),
  (SELECT COUNT(*) FROM flashcards WHERE content_status='PUBLISHED' AND lesson_id IS NULL)
FROM practice_completions p JOIN student_profiles s ON p.student_id=s.id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.flashcard-path.%@example.test' AND p.practice_type='FLASHCARDS'
UNION ALL
SELECT 'Rebuilt custom goal confirmed once with no deadline', COUNT(*), 1
FROM learning_plans p JOIN student_profiles s ON s.id=p.student_id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.goals.%@example.test' AND p.active AND p.confirmed AND p.deadline IS NULL
AND p.plan_reason='OTHER' AND p.reason_text='Read to my grandparents'
AND p.goal_text='Read the news with my grandparents'
UNION ALL
SELECT 'Original match and repeated lesson counted once each despite lost receipt', SUM(times_completed), 2
FROM class_activity_completions
WHERE lesson_id=1 AND student_id=1 AND activity_type='MATCHING' AND activity_id=6
UNION ALL
SELECT 'Account with lost deletion receipt no longer active', COUNT(*), 0
FROM users WHERE active AND email LIKE 'e2e.account-receipt.%@example.test'
UNION ALL
SELECT 'Class restored after merging concurrent edits', COUNT(*), 1
FROM course_packages WHERE id=1 AND title='Mandarin for Campus Life'
UNION ALL
SELECT 'Concurrent edit keeps the newer unpublished tracing activity', COUNT(*), 1
FROM tracing_exercises WHERE title='Newer tracing title' AND content_status='DRAFT'
AND hsk_level=2 AND meaning='water' AND stroke_count=4
UNION ALL
SELECT 'Rejected activity title never saved', COUNT(*), 0
FROM tracing_exercises WHERE title IN ('Stale title','Tracing a second draft')
UNION ALL
SELECT 'Cancelled class hint report and submitted lesson hint report leave one review', COUNT(*), 1
FROM ai_response_reports r JOIN users u ON u.id=r.student_user_id
WHERE u.email='student@fyp.local' AND r.feature_key='HINT' AND r.status='PENDING_REVIEW'
AND CHAR_LENGTH(r.ai_response_snapshot)>0
UNION ALL
SELECT 'Reassessment confirmed at HSK 4 after restarting setup', COUNT(*), 1
FROM learning_plans p JOIN student_profiles s ON s.id=p.student_id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.recheck-learner.%@example.test' AND p.active AND p.confirmed
AND p.placed_level='INTERMEDIATE' AND p.level_checked_at IS NOT NULL AND p.level_check_answered=8;
