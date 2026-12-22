-- Extra checks after the local mail, AI and workspace specs.
SELECT 'Three address changes confirmed in another account session' AS outcome, COUNT(*) AS observed, 3 AS expected
FROM users WHERE active AND email LIKE 'changed.e2e.mail-owner.%@example.test' AND email_verified_at IS NOT NULL
UNION ALL
SELECT 'Previous emails retained by active accounts', COUNT(*), 0
FROM users WHERE active AND email LIKE 'e2e.mail-owner.%@example.test'
UNION ALL
SELECT 'Existing learner still owns the same email', COUNT(*), 1
FROM users WHERE active AND email='student@fyp.local'
UNION ALL
SELECT 'One spent password reset after a lost receipt', COUNT(*), 1
FROM password_reset_tokens r JOIN users u ON u.id = r.user_id
WHERE u.email LIKE 'e2e.reset-recovery.%@example.test' AND r.used_at IS NOT NULL AND r.active_token_user_id IS NULL
UNION ALL
SELECT 'One enrolment after the interrupted lesson download', COUNT(*), 1
FROM class_enrolments e JOIN student_profiles p ON p.id = e.student_id JOIN users u ON u.id = p.user_id
WHERE u.email LIKE 'e2e.lesson-recovery.%@example.test' AND e.course_package_id = 1
UNION ALL
SELECT 'Signed out despite stalled navigation, no usable refresh token', COUNT(*), 1
FROM users u WHERE u.email LIKE 'e2e.workspace-exit.%@example.test'
  AND EXISTS (SELECT 1 FROM refresh_tokens t WHERE t.user_id = u.id AND t.revoked_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM refresh_tokens t WHERE t.user_id = u.id AND t.revoked_at IS NULL
      AND t.rotated_at IS NULL AND t.expires_at > CURRENT_TIMESTAMP);
