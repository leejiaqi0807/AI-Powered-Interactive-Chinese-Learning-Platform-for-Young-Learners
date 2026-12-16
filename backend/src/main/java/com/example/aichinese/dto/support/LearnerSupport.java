package com.example.aichinese.dto.support;

import static com.example.aichinese.dto.DtoNormalization.redactLength;

import java.time.LocalDateTime;
import java.util.List;

import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.entity.enums.SupportTopic;

/** Only the learner's own correspondence. Never expose staff identities or transport attempts. */
public final class LearnerSupport {
    private LearnerSupport() {
    }

    public record Ticket(int number, String subject, SupportTopic topic, LocalDateTime createdAt,
            SupportRequestStatus status, LocalDateTime closesAt, LocalDateTime updatedAt) {
        @Override
        public String toString() {
            return "Ticket[number=" + number + ", status=" + status + "]";
        }
    }

    public record Message(long id, boolean fromSupport, String body, LocalDateTime createdAt, boolean hasScreenshot) {
        @Override
        public String toString() {
            return "Message[fromSupport=" + fromSupport + ", body=" + redactLength(body) + "]";
        }
    }

    public record Conversation(Ticket request, List<Message> messages) {
    }
}
