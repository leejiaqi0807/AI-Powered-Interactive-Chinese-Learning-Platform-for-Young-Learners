-- A request keeps its place in the queue until it is answered, whatever else changes it (an undone close, a reply that
-- could not be delivered, something the requester adds).
ALTER TABLE support_requests
    ADD COLUMN waiting_since DATETIME(6) NULL,
    ADD INDEX idx_support_requests_status_waiting (request_status, waiting_since, id);

-- Without an answer, the requester waits since the first message that came after the last answer they received.
UPDATE support_requests request
SET request.waiting_since = COALESCE(
    (SELECT MIN(message.created_at)
     FROM support_messages message
     WHERE message.request_id = request.id AND message.from_support = 0
       AND message.id > COALESCE(
           (SELECT MAX(answer.id) FROM support_messages answer
            WHERE answer.request_id = request.id AND answer.delivery_status IN ('ACCEPTED', 'IN_APP')), 0)),
    request.created_at)
WHERE request.last_support_reply_at IS NULL;
