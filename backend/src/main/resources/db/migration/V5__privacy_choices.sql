-- No implied consent for existing accounts. The mutable setting is separate from historical evidence.
CREATE TABLE privacy_choices (
  user_id bigint NOT NULL,
  purpose varchar(16) NOT NULL,
  policy_version varchar(40) NOT NULL,
  allowed boolean NOT NULL,
  changed_at datetime(6) NOT NULL,
  PRIMARY KEY (user_id, purpose),
  CONSTRAINT privacy_choice_owner FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE privacy_events (
  id bigint NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id bigint NULL,
  purpose varchar(24) NOT NULL,
  policy_version varchar(40) NOT NULL,
  decision varchar(16) NOT NULL,
  language_code varchar(8) NOT NULL,
  recorded_at datetime(6) NOT NULL,
  INDEX privacy_event_expiry (recorded_at),
  INDEX privacy_event_owner (user_id, recorded_at),
  CONSTRAINT privacy_event_owner_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;
