package com.example.aichinese.service.learn;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.entity.LearningMistake;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearnQuestionType;

/** A waiting mistake is reviewed from its snapshot. */
class MistakeServiceGradableTests {

    private static final List<ChoiceOptionDto> WITH_PINYIN =
            List.of(new ChoiceOptionDto("谢谢", "xièxie"), new ChoiceOptionDto("写写", null), new ChoiceOptionDto("歇歇", null));

    @Test
    void aMistakeKeepsItsOptionsAsSaved() {
        GradableItem item = MistakeService.gradable(mistake());

        assertThat(item.options()).containsExactlyElementsOf(WITH_PINYIN);
        assertThat(item.isCorrect("谢谢")).isTrue();
        assertThat(item.isCorrect("写写")).isFalse();
    }

    private static LearningMistake mistake() {
        LearningMistake mistake = new LearningMistake();
        mistake.setItemRef("LISTENING#7#0");
        mistake.setAnswerKind(AnswerKind.CHOICE);
        mistake.setQuestionKind(LearnQuestionType.HANZI);
        mistake.setHanzi("谢谢");
        mistake.setPinyin("xièxie");
        mistake.setMeaning("thank you");
        mistake.setChoices(LearnAnswers.writeOptions(WITH_PINYIN));
        mistake.setAnswer("谢谢");
        return mistake;
    }
}
