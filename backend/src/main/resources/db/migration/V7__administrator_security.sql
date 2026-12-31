-- Additive only. No administrator is enrolled by a migration.
CREATE TABLE admin_factors (
  user_id bigint PRIMARY KEY,
  sealed_seed varbinary(128) NOT NULL,
  last_step bigint NOT NULL,
  activated_at datetime(6) NOT NULL,
  CONSTRAINT fk_admin_factor_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE admin_recovery_codes (
  user_id bigint NOT NULL,
  digest char(64) NOT NULL,
  expires_at datetime(6) NOT NULL,
  PRIMARY KEY(user_id, digest),
  CONSTRAINT fk_admin_recovery_factor FOREIGN KEY (user_id) REFERENCES admin_factors(user_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE admin_enrollments (
  user_id bigint PRIMARY KEY,
  handle_digest char(64) NOT NULL UNIQUE,
  sealed_seed varbinary(128) NOT NULL,
  code_digests varchar(650) NOT NULL,
  account_version bigint NOT NULL,
  expires_at datetime(6) NOT NULL,
  CONSTRAINT fk_admin_pending_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Short-lived throttle records commit even on rejected attempts. No FK to the locked account.
CREATE TABLE admin_proof_limits (
  user_id bigint PRIMARY KEY,
  failures int NOT NULL,
  until_at datetime(6) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE admin_sessions (
  family_id varchar(36) PRIMARY KEY,
  user_id bigint NOT NULL,
  label varchar(55) NOT NULL,
  started_at datetime(6) NOT NULL,
  seen_at datetime(6) NOT NULL,
  verified_until datetime(6),
  with_factor boolean NOT NULL,
  KEY idx_admin_sessions_user(user_id, started_at),
  CONSTRAINT fk_admin_session_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Never transfer step-up proof to an old session. Idle/absolute limits also apply to these rows.
INSERT INTO admin_sessions(family_id,user_id,label,started_at,seen_at,with_factor)
SELECT t.family_id,t.user_id,'Unknown',min(t.created_at),max(t.created_at),false
FROM refresh_tokens t JOIN user_roles ur ON ur.user_id=t.user_id JOIN roles r ON r.id=ur.role_id
WHERE r.name='ADMIN'
GROUP BY t.user_id,t.family_id
HAVING max(t.revoked_at IS NULL AND t.expires_at>CURRENT_TIMESTAMP(6))=1;
