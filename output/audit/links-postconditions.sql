-- Read only. Run after 13-entry-and-recovery on ai_chinese_learning_e2e.
SELECT 'Visitor retry stored one request' AS outcome, COUNT(*) AS observed, 1 AS expected
FROM support_requests WHERE requester_email = 'lost.receipt@example.test'
UNION ALL
SELECT 'Visitor retry stored one message', COUNT(*), 1
FROM support_requests r JOIN support_messages m ON m.request_id = r.id
WHERE r.requester_email = 'lost.receipt@example.test' AND NOT m.from_support
AND m.body = 'Please help me find the starting level for a beginner.';
