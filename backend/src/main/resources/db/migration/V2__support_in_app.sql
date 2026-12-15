-- Append to preserve the ordinals of all existing SMTP outcomes.
ALTER TABLE support_messages
    MODIFY COLUMN delivery_status ENUM('PENDING','ACCEPTED','UNCONFIRMED','IN_APP') DEFAULT NULL;
