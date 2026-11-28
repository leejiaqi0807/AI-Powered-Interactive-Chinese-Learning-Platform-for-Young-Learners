-- Account forms store addresses in lowercase. Preserve the rest of each mailbox spelling,
-- including accents, when matching owners or enforcing uniqueness.
ALTER TABLE users
    MODIFY email VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL;
UPDATE users SET email = LOWER(email) WHERE email <> LOWER(email);

ALTER TABLE admin_invites
    MODIFY email VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
    MODIFY unaccepted_email VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin
        GENERATED ALWAYS AS (CASE WHEN accepted_at IS NULL THEN email ELSE NULL END) STORED;
UPDATE admin_invites SET email = LOWER(email) WHERE email <> LOWER(email);
