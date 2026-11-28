CREATE TABLE operation_receipts (
    operation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    actor_user_id BIGINT NULL,
    request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    result_json JSON NULL,
    started_at DATETIME(6) NULL,
    support_request_id BIGINT NULL,
    PRIMARY KEY (operation_id),
    KEY idx_operation_receipts_actor (actor_user_id),
    KEY idx_operation_receipts_support (support_request_id),
    CONSTRAINT fk_operation_receipts_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_operation_receipts_support FOREIGN KEY (support_request_id) REFERENCES support_requests (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
