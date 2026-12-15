package com.example.aichinese.dto.ai;

import static com.example.aichinese.dto.DtoNormalization.redactLength;
import static com.example.aichinese.dto.DtoNormalization.sizeOrZero;

import java.util.List;

import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.entity.enums.QuizQuestionType;

import io.swagger.v3.oas.annotations.media.Schema;

public record AiQuizGeneratorResponse(
        String title,
        List<Question> questions,
        AiRequestStatus status,
        String message) {

    @Override
    public String toString() {
        return "AiQuizGeneratorResponse[title=" + redactLength(title)
                + ", questions=" + sizeOrZero(questions)
                + ", status=" + status
                + ", message=" + redactLength(message) + "]";
    }

    @Schema(name = "AiGeneratedQuizQuestion")
    public record Question(
            String questionText,
            QuizQuestionType questionType,
            List<String> options,
            String correctAnswer,
            String explanation,
            String pinyin,
            String translation) {

        @Override
        public String toString() {
            return "Question[questionType=" + questionType
                    + ", questionText=" + redactLength(questionText)
                    + ", options=" + sizeOrZero(options)
                    + ", correctAnswer=" + redactLength(correctAnswer)
                    + ", explanation=" + redactLength(explanation) + "]";
        }
    }
}
