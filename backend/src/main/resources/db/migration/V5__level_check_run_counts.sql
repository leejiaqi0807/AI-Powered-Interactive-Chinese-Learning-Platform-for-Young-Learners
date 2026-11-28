CREATE TABLE level_check_run_counts (
    run_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    counted_through INT NOT NULL,
    last_seen_at DATETIME(6) NOT NULL,
    PRIMARY KEY (run_id),
    KEY idx_level_check_run_counts_last_seen (last_seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
