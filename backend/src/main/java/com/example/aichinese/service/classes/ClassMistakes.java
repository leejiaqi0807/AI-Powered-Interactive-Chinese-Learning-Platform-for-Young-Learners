package com.example.aichinese.service.classes;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.entity.QuizAttempt;
import com.example.aichinese.entity.QuizAttemptAnswer;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.MistakeSource;
import com.example.aichinese.service.QuizScoring;
import com.example.aichinese.service.learn.GradableItem;
import com.example.aichinese.service.learn.MistakeService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Snapshot only at final grading, never while saving a draft. Revision remains usable after leaving a class. */
@Component
@RequiredArgsConstructor
class ClassMistakes {
    private final MistakeService mistakes;

    void record(QuizAttempt attempt, QuizQuestion question, List<QuizOption> options, QuizAttemptAnswer answer) {
        String given = answer.getSelectedOption() == null ? answer.getAnswerText() : answer.getSelectedOption().getOptionText();
        boolean choice = question.getQuestionType().isOptionBased();
        String key = choice ? QuizScoring.correctOption(options).getOptionText() : question.getCorrectAnswerText();
        if (key == null || key.isBlank()) return;
        String prompt = question.getQuestionText();
        var texts = new ArrayList<String>();
        if (choice) options.forEach(option -> texts.add(option.getOptionText()));
        else {
            texts.add(key);
            if (given != null && !given.isBlank()) texts.add(given);
            Collections.shuffle(texts);
        }
        // Number long, similar alternatives so truncating their display cannot turn two answers into one key.
        boolean indexed = texts.stream().anyMatch(value -> value.length() > 200);
        List<String> labels = new ArrayList<>();
        for (int i = 0; i < texts.size(); i++) {
            labels.add(indexed ? shortText((i + 1) + ". " + texts.get(i), 200) : texts.get(i));
        }
        String expected = labels.get(texts.indexOf(key));
        if (question.getQuestionType().needsAudio() || question.getQuestionType().needsImage()) {
            prompt = "Review the original media in Classes before choosing. " + prompt;
        }
        var item = new GradableItem(AnswerKind.CHOICE, null, shortText(prompt, 500), null, null, null, null,
                labels.stream().map(label -> new ChoiceOptionDto(label, null)).toList(), List.of(), expected,
                shortText(question.getExplanation(), 500));
        mistakes.record(attempt.getStudent(), MistakeSource.PRACTICE, "CLASS#" + question.getId(),
                shortText("Classes · " + attempt.getQuiz().getLesson().getTitle(), 200),
                item, shortText(given, 356));
    }

    private static String shortText(String value, int max) {
        if (value == null || value.length() <= max) return value;
        int end = Character.isHighSurrogate(value.charAt(max - 2)) ? max - 2 : max - 1;
        return value.substring(0, end) + "…";
    }
}
