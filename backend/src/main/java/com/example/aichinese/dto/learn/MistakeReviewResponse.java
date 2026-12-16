package com.example.aichinese.dto.learn;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.redactValue;
import static com.example.aichinese.dto.DtoNormalization.sizeOrZero;

import java.time.LocalDateTime;
import java.util.List;

/**
 * The review queue starts with unseen mistakes, then the least recently reviewed. Within a round, confident errors
 * come first, oldest errors first within each group. Each question's id is the mistake
 * id; {@code context} holds, in the same order, where it comes from and the last wrong answer (null when it was
 * skipped). Each hint request includes {@code runStartedAt} and {@code runSignature} so hints count toward this
 * review's allowance.
 */
public record MistakeReviewResponse(
        List<QuestionResponse> questions,
        List<ReviewContext> context,
        LocalDateTime runStartedAt,
        String runSignature) {

    @Override
    public String toString() {
        return "MistakeReviewResponse[questions=" + sizeOrZero(questions)
                + ", context=" + sizeOrZero(context)
                + ", runStartedAt=" + runStartedAt
                + ", runSignature=" + redactValue(runSignature) + "]";
    }

    /**
     * Where a review question comes from and what the student answered last time; {@code stillLearning} for a flashcard
     * marked "Still learning" in Flashcards.
     */
    public record ReviewContext(String sourceTitle, boolean fromLearn, String yourAnswer, boolean stillLearning,
            int wrongCount) {

        @Override
        public String toString() {
            return "ReviewContext[sourceTitle=" + sourceTitle
                    + ", fromLearn=" + fromLearn
                    + ", yourAnswer=" + redactLength(yourAnswer)
                    + ", stillLearning=" + stillLearning + "]";
        }
    }
}
