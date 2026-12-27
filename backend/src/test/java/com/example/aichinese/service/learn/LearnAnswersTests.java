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

    @Test
    void ignoresEmptyTilesAndRequiresContentOncePunctuationIsRemoved() {
        assertThat(LearnAnswers.tiles("我 \u200B 喜欢 \u3164 茶\uFE00 ！")).containsExactly("我", "喜欢", "茶\uFE00", "！");
        assertThat(LearnAnswers.matches("！\uFE0F", "！\uFE0F")).isFalse();
    }

    @Test
    void aSupplementaryLatinLetterKeepsTheSpaceOnBothSides() {
        String transcription = "读 " + Character.toString(0x10780) + " 音";
        assertThat(LearnAnswers.joinTiles(transcription)).isEqualTo(transcription);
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
            "我 今天 不 能 去, 今天 我 不 能 去", "我 九点 才 到 车站, 九点 我 才 到 车站",
            // Sentences the team writes itself, which no list can hold.
            "我 九 点 起床, 九 点 我 起床", "我 明天 去 学校, 明天 我 去 学校", "他 昨天 很 忙, 昨天 他 很 忙",
            "我 9 点 30 分 起床, 9 点 30 分 我 起床", "我们 星期六 一起 看 电影, 星期六 我们 一起 看 电影",
            "我 星期三 三 点 去 学校, 星期三 三 点 我 去 学校", "她 每天 早上 七 点 半 起床, 每天 早上 七 点 半 她 起床",
            "我 一 点 吃 午饭, 一 点 我 吃 午饭", "大家 现在 都 在 教室, 现在 大家 都 在 教室", "我 今天 两 点 来, 今天 我 两 点 来",
            "我 明天 和 朋友 去 看 电影, 明天 我 和 朋友 去 看 电影", "我们 周六 周日 都 休息, 周六 周日 我们 都 休息",
            "我 今天 到 三 楼 上课, 今天 我 到 三 楼 上课", "我 今晚 去 看 电影, 今晚 我 去 看 电影",
            "他 去年 去 了 北京, 去年 他 去 了 北京", "我们 下周 考试, 下周 我们 考试", "我 这个 月 很 忙, 这个 月 我 很 忙",
            "我 每 周六 游泳, 每 周六 我 游泳", "我们 下个 周末 去 爬山, 下个 周末 我们 去 爬山", "我 下 周三 去 北京, 下 周三 我 去 北京",
            "我 三月 八号 去 北京, 三月 八号 我 去 北京", "我 今年 三月 去 北京, 今年 我 三月 去 北京", "我 最近 很 忙, 最近 我 很 忙",
            "他 平时 六 点 起床, 平时 他 六 点 起床"})
    void translationAcceptsTheTimePhraseBeforeOrAfterTheSubjectWhileListeningRequiresTheSpokenOrder(
            String reference, String alternative) {
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, reference, alternative)).isTrue();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, alternative, reference)).isTrue();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.LISTEN_BUILD, alternative, reference)).isFalse();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.LISTEN_BUILD, reference, alternative)).isFalse();
    }

    /** The time or the pronoun is part of something longer here, so moving it alone makes another sentence or none. */
    @ParameterizedTest
    @CsvSource({"我 明天 的 飞机 很 早, 明天 我 的 飞机 很 早", "今天 我 妈妈 很 忙, 我 今天 妈妈 很 忙", "昨天 我们 俩 去 了, 我们 昨天 俩 去 了",
            "今天 我们 三 个 人 去, 我们 今天 三 个 人 去", "昨天 他 和 我 都 很 忙, 他 昨天 和 我 都 很 忙",
            "我 今天 和 明天 都 很 忙, 今天 我 和 明天 都 很 忙", "我 九 点 以前 到 学校, 九 点 我 以前 到 学校",
            "我 九 点 到 十 点 上课, 九 点 我 到 十 点 上课", "我 三 点 半 下课, 三 点 我 半 下课", "我 三 点 十五 下课, 三 点 我 十五 下课",
            "我 8 点 30 起床, 8 点 我 30 起床", "我 周一 三 五 上课, 周一 我 三 五 上课", "他 一点 都 不 忙, 一点 他 都 不 忙",
            "你 几 点 起床, 几 点 你 起床", "大家 早上 好, 早上 大家 好", "我 今天 两 点 来, 两 点 我 今天 来", "我 明天 去 学校, 我 去 明天 学校",
            "我 昨天 很 忙, 我 很 昨天 忙",
            "我 周五 前 交 作业, 周五 我 前 交 作业", "我们 周六 周日 都 休息, 周六 我们 周日 都 休息", "大家 周末 愉快, 周末 大家 愉快",
            "今天 我 和 妹妹 很 忙, 我 今天 和 妹妹 很 忙", "今天 我们 这儿 很 热, 我们 今天 这儿 很 热",
            "我 一点 一点 地 学 中文, 一点 一点 我 地 学 中文",
            "我 每 周 三 次 去 游泳, 每 周 三 我 次 去 游泳", "我 这个 星期 三 天 没 睡, 这个 星期 三 我 天 没 睡",
            "我 八号 楼 上课, 八号 我 楼 上课", "他 明年 的 计划 很 好, 明年 他 的 计划 很 好",
            "我们 上周 和 这周 都 很 忙, 上周 我们 和 这周 都 很 忙", "我 八月 三号 去 北京, 八月 我 三号 去 北京"})
    void translationRefusesATimeOrPronounTakenOutOfItsPhrase(String key, String built) {
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, key, built)).isFalse();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, key, key)).isTrue();
    }

    /** 我们明天学校见 shows that 我们 is the whole subject. In 今天我们学校放假 it belongs to 学校, and the time cannot come between them. */
    @Test
    void translationPutsTheTimeBehindAPronounOnlyIfThePronounIsTheWholeSubject() {
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, "我们 明天 学校 见", "明天 我们 学校 见")).isTrue();
        assertThat(LearnAnswers.isCorrect(LearnQuestionType.TRANSLATE_BUILD, "今天 我们 学校 放假", "我们 今天 学校 放假")).isFalse();
    }

    /** Sentences a teacher would mark right: built from the same tiles, with the whole meaning of the English. */
    @ParameterizedTest
    @CsvSource({"我 昨天 去 了 学校, 我 昨天 去 学校 了", "我 昨天 去 了 学校, 昨天 我 去 学校 了", "明天 是 十二 号, 明天 十二 号",
            "五 块 钱, 五 块", "我 住 在 宿舍, 我 在 宿舍 住", "我 住 在 宿舍, 我 住 宿舍", "食堂 在 哪儿, 哪儿 是 食堂", "我们 七 点 见, 七 点 见",
            "他 在 看 书 呢, 他 在 看 书", "他 在 看 书 呢, 他 看 书 呢", "请 把 护照 放 在 桌上, 护照 请 放 桌上",
            "空调 已经 修好 了, 空调 修好 了", "'由于 天气 原因， 会议 推迟 了', 会议 由于 天气 原因 推迟 了",
            "'如果 你 不 方便， 我们 就 改天 见', '你 如果 不 方便， 我们 就 改天 见'", "请 在 周五 之前 提交 报告, 报告 请 在 周五 之前 提交",
            "请 在 周五 之前 提交 报告, 在 周五 之前 请 提交 报告", "请 在 周五 之前 提交 报告, 报告 请 周五 之前 提交",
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
    void numericMarksUseTheEntireAdjacentCodePoint() {
        assertThat(LearnAnswers.matches("𠮷-5", "𠮷5")).isTrue();
        String two = Character.toString(0x104A2); // Osmanya digit two
        assertThat(LearnAnswers.normalize(two + ".5")).isEqualTo(two + ".5");
        assertThat(LearnAnswers.normalize(two + ":" + two)).isEqualTo(two + ":" + two);
        assertThat(LearnAnswers.normalize("1/" + two)).isEqualTo("1/" + two);
        assertThat(LearnAnswers.matches("-" + two, two)).isFalse();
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
