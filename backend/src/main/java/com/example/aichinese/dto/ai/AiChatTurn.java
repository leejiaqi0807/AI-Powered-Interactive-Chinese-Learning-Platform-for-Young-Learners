package com.example.aichinese.dto.ai;

import java.time.LocalDateTime;

import com.example.aichinese.util.PersonalDataRedactor;

/** A saved answer, its original question and whether the learner reported it. Older texts may predate today's redaction rules. */
public record AiChatTurn(Long chatMessageId, LocalDateTime createdAt, String question, String answer, boolean reported) {

    public AiChatTurn {
        question = PersonalDataRedactor.sanitizeAndRedact(question, 2000);
        answer = PersonalDataRedactor.sanitizeAndRedact(answer, 4000);
    }

    @Override
    public String toString() {
        return "AiChatTurn[chatMessageId=" + chatMessageId + "]";
    }
}
