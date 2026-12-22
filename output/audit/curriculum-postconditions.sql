-- Run after E2E_LOCAL_CURRICULUM on the disposable demo database.
WITH learner AS (
  SELECT s.* FROM student_profiles s JOIN users u ON u.id=s.user_id
  WHERE u.email LIKE 'e2e.curriculum.%@example.test'
), finished AS (
  SELECT c.*,l.lesson_kind,u.publish_status FROM learner s
  JOIN learn_lesson_completions c ON c.student_id=s.id
  JOIN learn_lessons l ON l.id=c.lesson_id JOIN learn_units u ON u.id=l.unit_id
), market AS (
  SELECT id FROM course_packages WHERE title='Mandarin at the weekend market' AND content_status='PUBLISHED'
    AND category_id IS NOT NULL AND best_after_unit=1
), live_lessons AS (
  SELECT l.id, l.module_id FROM market c JOIN learning_modules m ON m.course_package_id=c.id
  JOIN lessons l ON l.module_id=m.id WHERE l.content_status='PUBLISHED'
), ticket AS (
  SELECT id FROM support_requests WHERE requester_email LIKE 'e2e.market-help.%@example.test'
  AND request_status='SOLVED' AND closed_by='SUPPORT' AND solved_at IS NOT NULL
)
SELECT 'Published stops completed once each' AS outcome, COUNT(DISTINCT lesson_id) AS observed, 58 AS expected
FROM finished WHERE publish_status='PUBLISHED' AND best_accuracy=100
UNION ALL SELECT 'All normal and review lessons', COUNT(*), 51 FROM finished WHERE lesson_kind IN ('LESSON','REVIEW')
UNION ALL SELECT 'Optional bonus stops', COUNT(*), 5 FROM finished WHERE lesson_kind='BONUS'
UNION ALL SELECT 'Passed checkpoint attempts, excluding failures', SUM(attempts), 2 FROM finished WHERE lesson_kind='CHECKPOINT'
UNION ALL SELECT 'Draft stops completed', COUNT(*), 0 FROM finished WHERE publish_status='DRAFT'
UNION ALL SELECT 'Questions in finished stops', COUNT(*), 403 FROM finished f JOIN learn_questions q ON q.lesson_id=f.lesson_id
UNION ALL SELECT 'Attempts including replay', SUM(attempts), 59 FROM finished
UNION ALL SELECT 'Stored XP after replay', SUM(total_points), 740 FROM learner
UNION ALL SELECT 'XP transaction sum after replay', SUM(points_delta), 740 FROM points_transactions t JOIN learner s ON t.student_id=s.id
UNION ALL SELECT 'Enrolment in Everyday Conversations', COUNT(*), 1
FROM class_enrolments e JOIN student_profiles s ON s.id=e.student_id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.course.%@example.test' AND e.course_package_id=3
UNION ALL SELECT 'Four distinct completed class lessons', COUNT(DISTINCT p.lesson_id), 4
FROM lesson_progress p JOIN student_profiles s ON s.id=p.student_id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.course.%@example.test' AND p.completed AND p.completed_at IS NOT NULL
UNION ALL SELECT 'Three activities per class lesson completed exactly once', COUNT(DISTINCT a.lesson_id,a.activity_type), 12
FROM class_activity_completions a JOIN student_profiles s ON s.id=a.student_id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.course.%@example.test' AND a.times_completed=1
UNION ALL SELECT 'Distinct class quizzes with full marks', COUNT(DISTINCT a.quiz_id), 4
FROM quiz_attempts a JOIN student_profiles s ON s.id=a.student_id JOIN users u ON u.id=s.user_id
WHERE u.email LIKE 'e2e.course.%@example.test' AND a.submitted AND a.score=a.max_score AND a.max_score>0
UNION ALL SELECT 'New class published exactly once after cancellation', COUNT(*), 1
FROM market m JOIN audit_logs a ON a.target_id=m.id AND a.action_type='ADMIN_CLASS_PUBLISH'
UNION ALL SELECT 'Units with new published lessons', COUNT(DISTINCT module_id), 2 FROM live_lessons
UNION ALL SELECT 'Lessons published by author', COUNT(*), 4 FROM live_lessons
UNION ALL SELECT 'Questions attached to published class quizzes', COUNT(*), 20
FROM live_lessons l JOIN quizzes q ON q.lesson_id=l.id JOIN quiz_questions qq ON qq.quiz_id=q.id
WHERE q.content_status='PUBLISHED'
UNION ALL SELECT 'First enrolment in newly published class', COUNT(*), 1
FROM market m JOIN class_enrolments e ON e.course_package_id=m.id
JOIN student_profiles p ON p.id=e.student_id JOIN users u ON u.id=p.user_id
WHERE u.email LIKE 'e2e.market.%@example.test'
UNION ALL SELECT 'Reopened ticket closed by staff', COUNT(*), 1 FROM ticket
UNION ALL SELECT 'Ticket reopened once', COUNT(*), 1 FROM ticket t JOIN audit_logs a ON a.target_id=t.id
WHERE a.action_type='SUPPORT_REQUEST_REOPENED'
UNION ALL SELECT 'Original request, staff reply and learner follow-up', COUNT(*), 3
FROM ticket t JOIN support_messages m ON m.request_id=t.id;
