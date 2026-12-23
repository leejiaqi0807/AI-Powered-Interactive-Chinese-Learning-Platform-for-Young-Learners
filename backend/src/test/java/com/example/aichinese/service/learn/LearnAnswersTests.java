package com.example.aichinese.service.learn;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearnQuestionType;

/** How tiles read once joined: one rule for the verdict, the Revision tab and review, and the Learn path seed. */
class LearnAnswersTests {

    /** A space stays only next to a Latin letter. */
    @ParameterizedTest
    @CsvSource({
            "'教室 在 2 楼', 教室在2楼",
            "'教室　 在　2 楼', 教室在2楼",
            "'你 叫 什么 名字 ？', 你叫什么名字？",
            "'Good night', Good night",
            "'mā pà dú hē', mā pà dú hē",
            "'我 叫 Amira', 我叫 Amira"})
    void joinedTilesCloseUpExceptNextToALatinLetter(String tiles, String joined) {
        assertThat(LearnAnswers.joinTiles(tiles)).isEqualTo(joined);
    }

    /** An admin-written Drag & Drop item takes its hanzi from its joined tiles (PracticeCatalog), as built here. */
    @Test
    void aDragAndDropAnswerWithADigitReadsAsWritten() {
        String dragText = "教室 在 2 楼";
        GradableItem item = new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD, null,
                LearnAnswers.joinTiles(dragText), null, "The classroom is on floor 2.", null, List.of(),
                LearnAnswers.tiles(dragText), dragText, null);

        assertThat(item.check("2 楼 在 教室").correctAnswer()).isEqualTo("教室在2楼");
        assertThat(item.shown("2 楼 在 教室")).isEqualTo("2楼在教室");
    }

    @ParameterizedTest
    @CsvSource({"我 昨天 很 忙, 昨天 我 很 忙", "今天 下午 我 去 学校, 我 今天 下午 去 学校",
            "我 昨天 去 了 学校, 昨天 我 去 了 学校", "下课 以后 我 回家, 我 下课 以后 回家",
            "上课 以前 我 喝 咖啡, 我 上课 以前 喝 咖啡", "我 刚才 吃 了 饭, 刚才 我 吃 了 饭",
            "我 八 点 上课, 八 点 我 上课", "我们 七 点 见, 七 点 我们 见", "你 明天 有空 吗, 明天 你 有空 吗",
            "我 今天 不 能 去, 今天 我 不 能 去", "我 九点 才 到 车站, 九点 我 才 到 车站"})
    void translationAcceptsTheTimePhraseBeforeOrAfterTheSubjectWhileListeningRequiresTheSpokenOrder(
            String reference, String alternative) {
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, reference, alternative)).isTrue();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, alternative, reference)).isTrue();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.LISTEN_BUILD, alternative, reference)).isFalse();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.LISTEN_BUILD, reference, alternative)).isFalse();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, reference, "我 很 昨天 忙")).isFalse();
    }

    /** Sentences a teacher would mark right: built from the same tiles, with the whole meaning of the English. */
    @ParameterizedTest
    @CsvSource({"我 昨天 去 了 学校, 我 昨天 去 学校 了", "我 昨天 去 了 学校, 昨天 我 去 学校 了", "明天 是 十二 号, 明天 十二 号",
            "五 块 钱, 五 块", "我 住 在 宿舍, 我 在 宿舍 住", "食堂 在 哪儿, 哪儿 是 食堂", "我们 七 点 见, 七 点 见", "他 在 看 书 呢, 他 在 看 书",
            "空调 已经 修好 了, 空调 修好 了", "'由于 天气 原因， 会议 推迟 了', 会议 由于 天气 原因 推迟 了",
            "'如果 你 不 方便， 我们 就 改天 见', '你 如果 不 方便， 我们 就 改天 见'", "请 在 周五 之前 提交 报告, 报告 请 在 周五 之前 提交",
            "'只有 互相 合作， 才 能 按时 完成 项目', '只有 互相 合作， 项目 才 能 按时 完成'"})
    void translationAcceptsEveryListedWayToSayTheSame(String key, String built) {
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, key, built)).isTrue();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.LISTEN_BUILD, key, built)).isFalse();
    }

    @Test
    void translationStillRefusesASentenceThatLosesPartOfTheMeaning() {
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, "我昨天去了学校", "我去学校了")).isFalse();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, "现在三点半", "三点半")).isFalse();
    }

    /** Punctuation is ignored in a sentence, but not where it makes another number. */
    @Test
    void theMarksInsideANumberCount() {
        assertThat(LearnAnswers.normalize("现在 8：30。")).isEqualTo("现在8:30");
        assertThat(LearnAnswers.matches("3.5 ringgit", "35 ringgit")).isFalse();
        assertThat(LearnAnswers.matches("-5°C", "5°C")).isFalse();
        assertThat(LearnAnswers.matches("1,000", "1000")).isTrue();
        assertThat(LearnAnswers.matches("Room 5.", "room-5")).isTrue();
        assertThat(LearnAnswers.matches("你好！", "你好")).isTrue();
    }

    @Test
    void mixingTilesNeverPresentsAnAcceptedAlternativeAsTheStartingOrder() {
        List<String> answer = List.of("我", "昨天", "很", "忙");
        // The shuffle can produce either the reference order (259) or its valid alternative (263).
        for (long seed : List.of(259, 263)) {
            var mixed = LearnAnswers.mixedTiles(answer, List.of(), seed);
            assertThat(mixed).containsExactlyInAnyOrderElementsOf(answer);
            assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, "我昨天很忙", String.join("", mixed)))
                    .as("seed %d produced %s", seed, mixed).isFalse();
        }
    }

    @Test
    void mixingRepeatedTilesDoesNotLeaveTheAnswerAtTheFrontWhenAnotherOrderIsPossible() {
        List<String> answer = List.of("看", "看");
        // This shuffle leaves 看 看 你 看. Rotating once still reveals 看 看.
        List<String> mixed = LearnAnswers.mixedTiles(answer, List.of("你", "看"), 259);
        assertThat(mixed).containsExactlyInAnyOrder("看", "看", "你", "看");
        assertThat(mixed.subList(0, 2)).isNotEqualTo(answer);
    }

    /** A question about 大 (dà) whose answers are Chinese too: the verdict reads 小 with its own pinyin. */
    @Test
    void theVerdictGivesTheRightAnswersOwnPinyin() {
        List<ChoiceOptionDto> options = List.of(new ChoiceOptionDto("小", "xiǎo"), new ChoiceOptionDto("多", "duō"));
        GradableItem opposite = new GradableItem(AnswerKind.CHOICE, null, "Which is the opposite?", "大", "dà", null,
                null, options, List.of(), "小", null);
        assertThat(opposite.check("多").pinyin()).isEqualTo("xiǎo");
        // The right option is the one the answer key matches as answers are graded, punctuation aside.
        GradableItem punctuated = new GradableItem(AnswerKind.CHOICE, null, "Which is the opposite?", "大", "dà", null,
                null, options, List.of(), "小。", null);
        assertThat(punctuated.check("多").pinyin()).isEqualTo("xiǎo");

        // Answers without pinyin (meanings) keep the pinyin of the word asked about.
        GradableItem meaning = new GradableItem(AnswerKind.CHOICE, null, "What does 你好 mean?", "你好", "nǐ hǎo", null,
                null, List.of(new ChoiceOptionDto("Hello", null), new ChoiceOptionDto("Sorry", null)), List.of(), "Hello", null);
        assertThat(meaning.check("Hello").pinyin()).isEqualTo("nǐ hǎo");
    }

    @Test
    void answersMatchIgnoringCaseWidthSpacesAndPunctuationButNotTones() {
        assertThat(LearnAnswers.matches("Hello", " hello! ")).isTrue();
        assertThat(LearnAnswers.matches("我叫小美。", "我 叫 小美")).isTrue();
        assertThat(LearnAnswers.matches("我叫小美。", "我\ufeff叫小美")).isTrue();
        assertThat(LearnAnswers.matches("\ufeff", "\ufeff")).isFalse();
        assertThat(LearnAnswers.tiles("我\ufeff叫\u00a0小美")).containsExactly("我", "叫", "小美");
        assertThat(LearnAnswers.tiles("我\u001c叫\u001f小美")).containsExactly("我", "叫", "小美");
        assertThat(LearnAnswers.tiles(" \u00a0\ufeff ")).isEmpty();
        assertThat(LearnAnswers.matches("ＡＢＣ", "abc")).isTrue();
        assertThat(LearnAnswers.matches("mā", "ma")).isFalse();
        assertThat(LearnAnswers.matches("", "")).isFalse();
        assertThat(LearnAnswers.matches("谢谢", null)).isFalse();
    }
}
