-- The same transaction that removes the attachment reference schedules a reconciliation.
-- Contains only a server-generated file key, never the ticket, message or original filename.
CREATE TABLE pending_support_erasure (
    stored_name varchar(255) NOT NULL PRIMARY KEY,
    queued_at datetime(6) NOT NULL,
    checked_at datetime(6) NULL,
    INDEX retry_order (checked_at, queued_at)
) ENGINE=InnoDB;
