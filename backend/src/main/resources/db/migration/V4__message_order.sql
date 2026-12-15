-- Both histories follow serialized append order, even when application clocks disagree.
-- A question and answer are appended together. The same index serves a report's previous question
-- and the latest messages without a competing (session_id, sender_role, id) scan and sort.
ALTER TABLE ai_chat_messages
    ADD INDEX idx_ai_chat_messages_session_id (session_id, id),
    DROP INDEX idx_ai_chat_messages_session_role_id,
    DROP INDEX idx_ai_chat_messages_session_created;

ALTER TABLE support_messages
    ADD INDEX idx_support_messages_request_id (request_id, id),
    DROP INDEX idx_support_messages_request_created;
