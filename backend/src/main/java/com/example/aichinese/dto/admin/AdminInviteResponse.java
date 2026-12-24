package com.example.aichinese.dto.admin;

import static com.example.aichinese.dto.DtoNormalization.redactValue;

import java.time.LocalDateTime;

import io.swagger.v3.oas.annotations.media.Schema;

/** An admin invite whose invitee has not set a password yet. Its link works until {@code expiresAt}. */
public record AdminInviteResponse(Long id, String email, LocalDateTime sentAt, LocalDateTime expiresAt) {

    /** Only the lifecycle information needed to verify a save whose acknowledgement was lost. */
    @Schema(name = "AdminInviteStatus")
    public record Status(State state, LocalDateTime sentAt) {
    }

    public enum State {
        PENDING, CANCELLED, EXPIRED, REGISTERED
    }

    @Override
    public String toString() {
        return "AdminInviteResponse[id=" + id + ", email=" + redactValue(email) + ", sentAt=" + sentAt
                + ", expiresAt=" + expiresAt + "]";
    }
}
