-- Charges are recorded in integer micro-MYR for Claude, billing units for speech and recipients for mail.
CREATE TABLE cost_service_state (
    service VARCHAR(12) CHARACTER SET ascii PRIMARY KEY,
    blocked_until BIGINT NOT NULL DEFAULT 0,
    declined BIGINT NOT NULL DEFAULT 0,
    last_decline BIGINT NOT NULL DEFAULT 0
) ENGINE=InnoDB;
INSERT INTO cost_service_state (service) VALUES ('ALL'),('CLAUDE'),('SPEECH'),('MAIL');

CREATE TABLE cost_reservations (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    service VARCHAR(12) CHARACTER SET ascii NOT NULL,
    feature VARCHAR(40) CHARACTER SET ascii NOT NULL,
    actor BINARY(32) NOT NULL,
    fingerprint BINARY(32) NOT NULL,
    reserved_at BIGINT NOT NULL,
    usage_day DATE NOT NULL,
    amount BIGINT NOT NULL,
    outcome VARCHAR(12) CHARACTER SET ascii NOT NULL,
    input_tokens INT NULL,
    output_tokens INT NULL,
    INDEX ix_cost_day (service, usage_day),
    INDEX ix_cost_actor (actor, reserved_at),
    INDEX ix_cost_duplicate (fingerprint, reserved_at),
    INDEX ix_cost_time (reserved_at)
) ENGINE=InnoDB;
