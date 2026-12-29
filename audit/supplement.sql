-- Additional read-only MySQL checks, one result row per rule as in invariants.sql.
-- Run after application writes have committed. Empty source tables alone do not prove coverage.
WITH chat_turns AS (
  SELECT sender_role, message_text,
         ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY id) AS ordinal_in_session,
         LEAD(sender_role) OVER (PARTITION BY session_id ORDER BY id) AS next_sender
  FROM ai_chat_messages
)
SELECT 'platform_safety_settings' AS rule_name, COUNT(*) AS conflicts
FROM system_settings
WHERE (setting_key IN ('sensitive_word_filter_enabled','ai_safety_check_enabled')
       AND setting_value NOT IN ('true','false'))
   OR (setting_key='ai_disclaimer_text' AND (TRIM(setting_value)='' OR CHAR_LENGTH(setting_value)>200))
UNION ALL
-- AccountDeletionService replaces every historic actor email, even after email changes.
SELECT 'audit_actor_erasure', COUNT(*) FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id
WHERE TRIM(a.action_type)='' OR (u.deleted_at IS NOT NULL AND NOT (a.actor_email <=> u.email))
UNION ALL
SELECT 'category_display', COUNT(*) FROM learning_categories WHERE sort_order<1 OR TRIM(name)=''
UNION ALL
-- Membership survives archival. Leaving a class removes membership but keeps progress.
SELECT 'enrolment_class', COUNT(*) FROM class_enrolments e JOIN course_packages c ON c.id=e.course_package_id
WHERE c.content_status='DRAFT'
UNION ALL
SELECT 'watched_lesson_started', COUNT(*) FROM video_progress p
JOIN recorded_lesson_videos v ON v.id=p.recorded_video_id
WHERE p.completed AND NOT EXISTS (
  SELECT 1 FROM lesson_progress l WHERE l.student_id=p.student_id AND l.lesson_id=v.lesson_id)
UNION ALL
SELECT 'guidebook_phrases', COUNT(*) FROM learn_unit_phrases
WHERE position<1 OR TRIM(hanzi)='' OR TRIM(pinyin)='' OR TRIM(meaning)=''
UNION ALL
SELECT 'learn_playable_lessons', COUNT(*) FROM learn_lessons l JOIN learn_units u ON u.id=l.unit_id
WHERE u.publish_status='PUBLISHED' AND (l.position<1 OR TRIM(l.title)='' OR l.minutes<1 OR l.xp_reward<1
  OR NOT EXISTS (SELECT 1 FROM learn_questions q WHERE q.lesson_id=l.id))
UNION ALL
-- LearnQuestionGenerator tags each checkpoint question with the unit it tests.
-- Guard JSON functions because choices is a text column.
SELECT 'learn_question_material', COUNT(*) FROM learn_questions q
JOIN learn_lessons l ON l.id=q.lesson_id JOIN learn_units u ON u.id=l.unit_id
LEFT JOIN learn_units s ON s.id=q.source_unit_id
WHERE q.position<1 OR TRIM(q.answer)=''
   OR (q.question_kind IN ('LISTEN_CHOOSE','LISTEN_BUILD') AND NULLIF(TRIM(q.audio_text),'') IS NULL)
   OR (l.lesson_kind='CHECKPOINT' AND (s.id IS NULL OR s.path_level<>u.path_level))
   OR CASE WHEN JSON_VALID(q.choices) THEN JSON_TYPE(q.choices)<>'ARRAY' OR JSON_LENGTH(q.choices)=0
           ELSE TRUE END
UNION ALL
-- LevelCheckNextRequest.MAX_ANSWERS is 8. The first accepted step creates the counter.
SELECT 'level_check_steps', COUNT(*) FROM level_check_run_counts
WHERE counted_through NOT BETWEEN 1 AND 8 OR NOT IS_UUID(run_id)
UNION ALL
-- PracticeCatalog.validateDragDrop requires a meaning and at least two nonblank tiles.
SELECT 'drag_drop_sentences', COUNT(*) FROM drag_drop_activities a
LEFT JOIN drag_drop_items i ON i.drag_drop_activity_id=a.id
WHERE a.content_status='PUBLISHED' AND (i.id IS NULL OR TRIM(i.target_zone)=''
  OR i.drag_text NOT REGEXP '[^[:space:]][[:space:]]+[^[:space:]]')
UNION ALL
-- Skips may have no confidence. A hint can never lead to SURE.
SELECT 'practice_answer_confidence', COUNT(*) FROM practice_answers
WHERE practice_type IN ('FLASHCARDS','TRACING')
   OR (practice_type='MATCHING' AND confidence IS NOT NULL)
   OR (hint_used AND confidence='SURE')
   OR SUBSTRING_INDEX(item_ref,'#',1)<>practice_type
   OR item_ref NOT REGEXP '^[A-Z_]+#[1-9][0-9]*#.+$'
UNION ALL
-- Hints may outlive the question or mistake. Check the signed run and scope format only.
SELECT 'hint_item_scope', COUNT(*) FROM served_hints
WHERE NOT IS_UUID(run_id)
   OR item_ref NOT REGEXP '^(LESSON#[1-9][0-9]*#[1-9][0-9]*|MISTAKES#[1-9][0-9]*|PRACTICE#(FLASHCARDS|LISTENING|TRACING|DRAG_DROP|MATCHING|TYPING)#[1-9][0-9]*#.+)$'
UNION ALL
-- RewardBadge names are how XpService resolves the award and Progress looks it up.
SELECT 'badge_catalogue', COUNT(*) FROM badges
WHERE name NOT IN ('First Steps','Streak Explorer','XP Starter','Quiz Star','Lesson Finisher',
                   '10-day Streak','Unit Champion','300 XP')
   OR NULLIF(TRIM(description),'') IS NULL
UNION ALL
-- DEFAULT and OFF intentionally retain saved settings. Only CUSTOM must be usable.
SELECT 'custom_provider_fields', COUNT(*) FROM ai_feature_configs
WHERE source='CUSTOM' AND (
  (feature='LIVE_VIDEO' AND NULLIF(TRIM(deployment_id),'') IS NULL)
  OR (feature<>'LIVE_VIDEO' AND NULLIF(TRIM(secret_ciphertext),'') IS NULL)
  OR (feature='PRONUNCIATION_CHECK' AND (NULLIF(TRIM(access_id),'') IS NULL
      OR app_id IS NULL OR app_id NOT REGEXP '^[0-9]{1,20}$'))
  OR (feature NOT IN ('LIVE_VIDEO','PRONUNCIATION_CHECK') AND (
      provider IS NULL OR provider NOT IN ('openai','anthropic','deepseek','openai-compatible')
      OR (feature='HANDWRITING_CHECK' AND provider NOT IN ('openai','anthropic'))
      OR (provider='openai-compatible' AND NULLIF(TRIM(api_base_url),'') IS NULL)
      OR (provider IN ('deepseek','openai-compatible') AND NULLIF(TRIM(model_name),'') IS NULL)
      OR (effort IS NOT NULL AND provider<>'anthropic'))))
UNION ALL
-- AiService.completeChat stores adjacent USER and ASSISTANT messages in one transaction.
SELECT 'chat_turn_order', COUNT(*) FROM chat_turns
WHERE TRIM(message_text)='' OR (MOD(ordinal_in_session,2)=1 AND (sender_role<>'USER' OR next_sender IS NULL))
   OR (MOD(ordinal_in_session,2)=0 AND sender_role<>'ASSISTANT')
UNION ALL
SELECT 'ai_log_feature_role', COUNT(*) FROM ai_usage_logs
WHERE user_role<>IF(feature_key='QUIZ_DRAFT','ADMIN','STUDENT') OR token_count<0
UNION ALL
-- A minute window may cross midnight. A demo counter may have no requests yet.
-- An admitted request increments both counters, so a positive minute requires a nonzero day.
SELECT 'ai_quota_reservations', COUNT(*) FROM ai_usage_quota_counters
WHERE minute_count>0 AND day_count=0
UNION ALL
-- SupportRequestNumberSequence starts at 1000 and never reuses numbers of erased requests.
SELECT 'support_next_number', COUNT(*) FROM (
  SELECT id FROM support_request_numbers WHERE id<>1 OR next_number<1000
    OR next_number<=(SELECT MAX(request_number) FROM support_requests)
  UNION ALL
  SELECT 1 WHERE EXISTS (SELECT 1 FROM support_requests)
    AND NOT EXISTS (SELECT 1 FROM support_request_numbers WHERE id=1)
) invalid_counters
UNION ALL
-- External calls may reserve a receipt before a result exists. Ticket writes are atomic,
-- including visitor submissions, and the actor is either the ticket owner or an administrator.
SELECT 'operation_receipt_identity', COUNT(*) FROM operation_receipts o
LEFT JOIN support_requests r ON r.id=o.support_request_id
WHERE NOT IS_UUID(o.operation_id) OR o.request_hash NOT REGEXP '^[0-9a-f]{64}$'
   OR (o.support_request_id IS NOT NULL AND (o.result_json IS NULL
       OR (NOT (o.actor_user_id <=> r.requester_user_id) AND NOT EXISTS (
           SELECT 1 FROM user_roles ur JOIN roles z ON z.id=ur.role_id
           WHERE ur.user_id=o.actor_user_id AND z.name='ADMIN'))));
