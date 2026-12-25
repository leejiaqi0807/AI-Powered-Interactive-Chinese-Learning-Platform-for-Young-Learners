package com.example.aichinese.service.learn;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearnQuestionType;

/** Hint ladders are written from the answer key: never wrong, and the answer is never ruled out or named early. */
class HintBuilderTests {

    private static GradableItem quiz(String explanation) {
        List<ChoiceOptionDto> options = List.of(
                new ChoiceOptionDto("Bill", null), new ChoiceOptionDto("Menu", null),
                new ChoiceOptionDto("Rice", null), new ChoiceOptionDto("Cup", null),
                new ChoiceOptionDto("MENU", null)); // Both spellings earn credit.
        return new GradableItem(AnswerKind.CHOICE, null, "What does 菜单 mean?", "菜单", "càidān", null, null, options,
                List.of(), "Menu", explanation);
    }

    @Test
    void aChoiceRulesOutOneAnswerThenGivesAClueThenLeavesTwo() {
        List<HintDto.Step> ladder = HintBuilder.ladder(quiz("菜单 (càidān) is the menu at a restaurant."));
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly("RULE_OUT", "CLUE", "TWO_LEFT");
        assertThat(ladder.get(0).ruledOut()).containsExactly("Cup");
        assertThat(ladder.get(1).text()).isEqualTo("菜单 (càidān) is the ___ at a restaurant.");
        assertThat(ladder.get(2).words()).containsExactly("Bill", "Menu");
        assertThat(ladder.get(2).ruledOut()).containsExactlyInAnyOrder("Cup", "Rice");
    }

    /** A hint is one step: the rung the level reaches, with what the lighter rungs rule out. */
    @Test
    void aSingleHintIsTheRungOfTheLevelsDepthWithTheAnswersRuledOutBeforeIt() {
        GradableItem item = quiz("菜单 (càidān) is the menu at a restaurant.");
        var ladder = HintBuilder.ladder(item);
        HintDto.Step deep = HintBuilder.single(ladder, 2);
        assertThat(deep.kind()).isEqualTo("CLUE");
        assertThat(deep.text()).isEqualTo("菜单 (càidān) is the ___ at a restaurant.");
        assertThat(deep.ruledOut()).containsExactly("Cup");

        HintDto.Step nudge = HintBuilder.single(ladder, 1);
        assertThat(nudge.kind()).isEqualTo("RULE_OUT");

        // An answer ruled out by two rungs is named once.
        assertThat(HintBuilder.single(ladder, 3).ruledOut()).containsExactlyInAnyOrder("Cup", "Rice");

        // A ladder shorter than the depth gives its last rung; an empty one gives none.
        assertThat(HintBuilder.single(HintBuilder.pairLadder(item), 2).kind()).isEqualTo("PAIR");
        assertThat(HintBuilder.single(List.of(), 2)).isNull();
    }

    @Test
    void aLevelGetsOnlyTheRungsItsDepthReaches() {
        List<HintDto.Step> ladder = HintBuilder.ladder(quiz(null));
        assertThat(HintBuilder.single(ladder, 1).kind()).isEqualTo("RULE_OUT");
        // Without an explanation, the clue is the answer's first letter.
        HintDto.Step clue = HintBuilder.single(ladder, 2);
        assertThat(clue.kind()).isEqualTo("FIRST_LETTER");
        assertThat(clue.words()).containsExactly("M");
        String deseret = "𐐨𐑌";
        GradableItem supplementary = new GradableItem(AnswerKind.CHOICE, null, "Choose a word", null, null,
                null, null, List.of(new ChoiceOptionDto(deseret, null), new ChoiceOptionDto("other", null)),
                List.of(), deseret, null);
        HintDto.Step initial = HintBuilder.single(HintBuilder.ladder(supplementary), 1);
        assertThat(initial.kind()).isEqualTo("FIRST_LETTER");
        assertThat(initial.words()).containsExactly("𐐀");
    }

    @Test
    void anExplanationThatDoesNotNameTheAnswerIsNotUsedAsAClue() {
        GradableItem item = quiz("You read it on the wall of a café.");
        assertThat(HintBuilder.ladder(item).get(1).kind()).isEqualTo("FIRST_LETTER");
    }

    @Test
    void vacuousExplanationsContainingOnlyShownPromptFieldsFallBackToFirstLetterOrSound() {
        GradableItem meaningQuestion = new GradableItem(
                AnswerKind.CHOICE, LearnQuestionType.MEANING, "What does 茶 mean?",
                "茶", "chá", null, null,
                List.of(new ChoiceOptionDto("Tea", null), new ChoiceOptionDto("Water", null),
                        new ChoiceOptionDto("Coffee", null), new ChoiceOptionDto("Milk", null)),
                List.of(), "Tea", "茶 (chá) means “Tea”.");
        assertThat(HintBuilder.ladder(meaningQuestion).get(1).kind()).isEqualTo("FIRST_LETTER");

        GradableItem hanziQuestion = new GradableItem(
                AnswerKind.CHOICE, LearnQuestionType.HANZI, "Choose the Hanzi for library.",
                "图书馆", "túshūguǎn", "library", null,
                List.of(new ChoiceOptionDto("图书馆", null), new ChoiceOptionDto("食堂", null),
                        new ChoiceOptionDto("教室", null), new ChoiceOptionDto("宿舍", null)),
                List.of(), "图书馆", "“library” is 图书馆 (túshūguǎn) where books are kept.");
        HintDto.Step clue = HintBuilder.ladder(hanziQuestion).get(1);
        assertThat(clue.kind()).isEqualTo("CLUE");
        assertThat(clue.text()).doesNotContain("图书馆").doesNotContain("túshūguǎn");
    }

    /** An answer or its pinyin written with a capital beyond ASCII ("CAFÉ", "Ài") is still left out of the clue. */
    @Test
    void theClueLeavesOutTheAnswerAndItsPinyinWhateverTheirCase() {
        assertThat(HintBuilder.maskedExplanation(
                "CAFÉ is where you drink a coffee.", new ChoiceOptionDto("Café", null), null, null, null, null))
                .isEqualTo("___ is where you drink a coffee.");
        assertThat(HintBuilder.maskedExplanation(
                "Ài (爱) is what you feel for your family.", new ChoiceOptionDto("爱", "ài"), null, null, null, null))
                .isEqualTo("___ (___) is what you feel for your family.");
        // Both answer pinyin and prompt pinyin variant are masked when both are supplied.
        assertThat(HintBuilder.maskedExplanation(
                "你好 (nǐ hǎo / ní hǎo) is the everyday greeting.",
                new ChoiceOptionDto("你好", "nǐ hǎo"), null, null, null, "ní hǎo"))
                .isEqualTo("___ (___ / ___) is the everyday greeting.");
    }

    @Test
    void aClueMasksEveryEquivalentSpellingOfTheAnswerAndItsPinyin() {
        assertThat(HintBuilder.maskedExplanation(
                "爱 (a\u0300i) is what you feel for your family.", new ChoiceOptionDto("爱", "ài"), null, null, null, null))
                .isEqualTo("___ (___) is what you feel for your family.");
        assertThat(HintBuilder.maskedExplanation(
                "Café and Cafe\u0301 refer to a place to drink coffee.", new ChoiceOptionDto("Cafe\u0301", null),
                null, null, null, null))
                .isEqualTo("___ and ___ refer to a place to drink coffee.");
    }

    @Test
    void aClueMasksWordsNextToHanziAndPreservesLongerWords() {
        assertThat(HintBuilder.maskedExplanation(
                "Menu\nmeans 菜单. 请看Me\u200Bnu选择菜品, not submenu.",
                new ChoiceOptionDto("Menu", null), null, null, null, null))
                .isEqualTo("___ means 菜单. 请看___选择菜品, not submenu.");
    }

    @Test
    void anInitialThatIsTheEntireAnswerFallsBackToAPartialHint() {
        var listening = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.LISTEN_CHOOSE, null,
                null, null, null, "啊", List.of(new ChoiceOptionDto("a", null), new ChoiceOptionDto("o", null)),
                List.of(), "a", null);
        assertThat(HintBuilder.ladder(listening)).extracting(HintDto.Step::kind).containsExactly("LISTEN_SLOW");

        var initial = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.PINYIN, "Choose the initial",
                "上", null, null, null, List.of(new ChoiceOptionDto("sh", null), new ChoiceOptionDto("zh", null)),
                List.of(), "sh", null);
        assertThat(HintBuilder.ladder(initial)).singleElement().satisfies(step -> {
            assertThat(step.kind()).isEqualTo("FIRST_LETTER");
            assertThat(step.words()).containsExactly("S");
        });
    }

    @Test
    void aClueMasksWidthVariantsAndDoesNotRevealASingleLetterWithPunctuation() {
        assertThat(HintBuilder.maskedExplanation(
                "Menu or Ｍｅｎｕ lists what you can order.", new ChoiceOptionDto("Menu", null), null, null, null, null))
                .isEqualTo("___ or ___ lists what you can order.");
        GradableItem single = new GradableItem(AnswerKind.CHOICE, null, "Choose a word", null, null,
                null, null, List.of(new ChoiceOptionDto("I.", null), new ChoiceOptionDto("Other", null)),
                List.of(), "I.", null);
        assertThat(HintBuilder.ladder(single)).isEmpty();
    }

    @Test
    void listeningStartsWithTheSoundToListenFor() {
        List<ChoiceOptionDto> options = List.of(
                new ChoiceOptionDto("一杯茶", "yì bēi chá"), new ChoiceOptionDto("一碗米饭", "yì wǎn mǐfàn"),
                new ChoiceOptionDto("两杯咖啡", "liǎng bēi kāfēi"));
        GradableItem item = new GradableItem(AnswerKind.CHOICE, null, "Which phrase did you hear?", null, null, null,
                "两杯咖啡", options, List.of(), "两杯咖啡", null);
        List<HintDto.Step> ladder = HintBuilder.ladder(item);
        // Three answers: once one is ruled out two are left, so there is no third rung.
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly("FIRST_SOUND", "RULE_OUT");
        assertThat(ladder.get(0).text()).isEqualTo("l");
        // The deeper hint of a beginner says no less: the same sound, with an answer ruled out.
        HintDto.Step deep = HintBuilder.single(ladder, 2);
        assertThat(deep.kind()).isEqualTo("FIRST_SOUND");
        assertThat(deep.text()).isEqualTo("l");
        assertThat(deep.ruledOut()).containsExactly("一碗米饭");
    }

    /** "What does she want?": the recording begins with 我, not with the answer inside it. */
    @Test
    void listeningNamesNoFirstSoundWhenTheAnswerIsOnlyPartOfTheRecording() {
        List<ChoiceOptionDto> options = List.of(new ChoiceOptionDto("茶", "chá"), new ChoiceOptionDto("咖啡", "kāfēi"),
                new ChoiceOptionDto("水", "shuǐ"));
        GradableItem item = new GradableItem(AnswerKind.CHOICE, null, "What does she want?", null, null, null,
                "我要一杯咖啡。", options, List.of(), "咖啡", null);
        assertThat(HintBuilder.ladder(item)).extracting(HintDto.Step::kind).containsExactly("RULE_OUT");
    }

    /** "The answer starts with m" fits mā, mǎ and mà alike, so such a clue is left out. */
    @Test
    void aSoundOrLetterThatEveryOpenAnswerSharesIsNoClue() {
        List<ChoiceOptionDto> tones = List.of(new ChoiceOptionDto("mǎ", null), new ChoiceOptionDto("mā", null),
                new ChoiceOptionDto("mà", null));
        GradableItem pinyin = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.PINYIN, null, "妈", null, null,
                null, tones, List.of(), "mā", null);
        assertThat(HintBuilder.ladder(pinyin)).extracting(HintDto.Step::kind).containsExactly("RULE_OUT");

        // "to eat" is ruled out first; "T" then still fits both answers that are left.
        List<ChoiceOptionDto> verbs = List.of(new ChoiceOptionDto("to drink", null), new ChoiceOptionDto("to look", null),
                new ChoiceOptionDto("rice", null));
        GradableItem meaning = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.MEANING, null, "喝", "hē", null,
                null, verbs, List.of(), "to drink", null);
        assertThat(HintBuilder.ladder(meaning)).extracting(HintDto.Step::kind).containsExactly("RULE_OUT");
    }

    /** A typed word in Revision: every look-alike starts with the same sound, so the hint leaves two of them. */
    @Test
    void theSharedSoundOfATypedWordsLookAlikesIsNoClue() {
        GradableItem typed = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.HANZI, null, "谢谢", "xièxie",
                "Thank you", null, Stream.of("谢", "谢谢", "写写", "歇歇").map(text -> new ChoiceOptionDto(text, null)).toList(),
                List.of(), "谢谢", null);
        List<HintDto.Step> ladder = HintBuilder.ladder(typed);
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly("RULE_OUT", "TWO_LEFT");
        assertThat(HintBuilder.single(ladder, 2).words()).containsExactly("谢", "谢谢");
    }

    @Test
    void practiceListeningWithEnglishOptionsDoesNotTreatEnglishAsPinyin() {
        List<ChoiceOptionDto> options = List.of(
                new ChoiceOptionDto("Hot", null),
                new ChoiceOptionDto("Cold", null),
                new ChoiceOptionDto("Windy", null));
        GradableItem withExplanation = new GradableItem(AnswerKind.CHOICE, null, "What is the weather like?",
                null, null, null, "今天很热。", options, List.of(), "Hot", "热 (rè) means hot outside today.");
        List<HintDto.Step> explainedLadder = HintBuilder.ladder(withExplanation);
        assertThat(explainedLadder).extracting(HintDto.Step::kind).containsExactly("CLUE", "RULE_OUT");
        assertThat(explainedLadder.get(0).text()).isEqualTo("热 (rè) means ___ outside today.");

        GradableItem withoutExplanation = new GradableItem(AnswerKind.CHOICE, null, "What is the weather like?",
                null, null, null, "今天很热。", options, List.of(), "Hot", null);
        List<HintDto.Step> letterLadder = HintBuilder.ladder(withoutExplanation);
        assertThat(letterLadder).extracting(HintDto.Step::kind).containsExactly("FIRST_LETTER", "RULE_OUT");
        assertThat(letterLadder.get(0).words()).containsExactly("H");
    }

    @Test
    void learnListenChooseWithPinyinTextOptionsStillGivesFirstSound() {
        List<ChoiceOptionDto> options = List.of(
                new ChoiceOptionDto("shān", null),
                new ChoiceOptionDto("sān", null),
                new ChoiceOptionDto("shāng", null));
        GradableItem item = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.LISTEN_CHOOSE, null,
                null, null, null, "山", options, List.of(), "shān", null);
        List<HintDto.Step> ladder = HintBuilder.ladder(item);
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly("FIRST_SOUND", "RULE_OUT");
        assertThat(ladder.get(0).text()).isEqualTo("sh");
    }

    @Test
    void twoOptionHanziListeningWithoutPinyinOrExplanationStillProvidesAFallbackHint() {
        GradableItem multiChar = new GradableItem(AnswerKind.CHOICE, null, "Which phrase did you hear?",
                null, null, null, "一杯茶",
                List.of(new ChoiceOptionDto("一杯茶", null), new ChoiceOptionDto("两杯咖啡", null)),
                List.of(), "一杯茶", null);
        List<HintDto.Step> multiLadder = HintBuilder.ladder(multiChar);
        assertThat(multiLadder).extracting(HintDto.Step::kind).containsExactly("FIRST_LETTER");
        assertThat(multiLadder.get(0).words()).containsExactly("一");

        GradableItem singleChar = new GradableItem(AnswerKind.CHOICE, null, "Which character did you hear?",
                null, null, null, "茶",
                List.of(new ChoiceOptionDto("茶", null), new ChoiceOptionDto("水", null)),
                List.of(), "茶", null);
        List<HintDto.Step> singleLadder = HintBuilder.ladder(singleChar);
        assertThat(singleLadder).extracting(HintDto.Step::kind).containsExactly("LISTEN_SLOW");
    }

    @Test
    void aSentenceGivesItsFirstWordThenTheWordsThatDoNotBelongThenAllButTheLast() {
        GradableItem item = new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD, null, "我去图书馆看看",
                "Wǒ qù túshūguǎn kànkan.", "I'll go have a look at the library.", null, List.of(),
                List.of("看", "吃饭", "去", "看", "我", "学校", "看", "图书馆"), "我 去 图书馆 看 看", null);
        List<HintDto.Step> ladder = HintBuilder.ladder(item);
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly("FIRST_TILE", "LEAVE_OUT", "ORDER_START");
        assertThat(ladder.get(0).words()).containsExactly("我");
        assertThat(ladder.get(1).words()).containsExactlyInAnyOrder("吃饭", "学校");
        assertThat(HintBuilder.single(ladder, 3).ruledOut()).containsExactlyInAnyOrder("吃饭", "学校");
        assertThat(ladder.get(2).words()).containsExactly("我", "去", "图书馆", "看");
    }

    @Test
    void sentenceHintsKeepEquivalentTilesAvailable() {
        var item = new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD, null, "我在2楼",
                null, null, null, List.of(), List.of("我", "在", "２", "2", "楼", "层"), "我 在 2 楼", null);
        assertThat(item.isCorrect("我 在 ２ 楼")).isTrue();
        assertThat(HintBuilder.single(HintBuilder.ladder(item), 2).ruledOut()).containsExactly("层");
    }

    @Test
    void sentenceHintsKeepTilesThatJoinOrSplitWordsOfTheSameAnswer() {
        var item = new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD, null, "我去学校",
                null, null, null, List.of(), List.of("我", "去", "学", "校", "学校", "我去", "吃"), "我 去 学校", null);
        assertThat(item.isCorrect("我去 学 校")).isTrue();
        assertThat(HintBuilder.single(HintBuilder.ladder(item), 2).ruledOut()).containsExactly("吃");
    }

    @Test
    void aTileJoinedToThePronounCanBelongToAnotherAcceptedTimeOrder() {
        List<String> tiles = List.of("我", "今天", "九点", "起床", "今天我", "我起床", "昨天");
        var translation = new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD,
                null, "我今天九点起床", null, null, null, List.of(), tiles, "我 今天 九点 起床", null);
        assertThat(translation.isCorrect("今天我 九点 起床")).isTrue();
        assertThat(translation.isCorrect("今天 九点 我起床")).isTrue();
        assertThat(HintBuilder.single(HintBuilder.ladder(translation), 2).ruledOut()).containsExactly("昨天");

        var listening = new GradableItem(AnswerKind.BUILD, LearnQuestionType.LISTEN_BUILD,
                null, "我今天九点起床", null, null, null, List.of(), tiles, translation.answer(), null);
        assertThat(HintBuilder.single(HintBuilder.ladder(listening), 2).ruledOut())
                .containsExactly("今天我", "我起床", "昨天");
    }

    @Test
    void sentenceHintsKeepTheTilesOfAnotherAcceptedWording() {
        var item = new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD, null, "食堂在哪儿？",
                null, null, null, List.of(), List.of("哪儿", "去", "食堂", "是", "在"), "食堂 在 哪儿", null);
        assertThat(item.isCorrect("哪儿 是 食堂")).isTrue();
        assertThat(HintBuilder.single(HintBuilder.ladder(item), 2).ruledOut()).containsExactly("去");
    }

    @Test
    void typingGivesTheSoundsNeverTheCharacters() {
        GradableItem item = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.HANZI, null, "谢谢", "xièxie",
                "Thank you", null, List.of(new ChoiceOptionDto("谢谢", "xièxie"), new ChoiceOptionDto("写写", null)),
                List.of(), "谢谢", null);
        List<HintDto.Step> ladder = HintBuilder.typingLadder(item);
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly("FIRST_SOUND", "INITIALS", "TYPE_THIS");
        assertThat(ladder.get(0).text()).isEqualTo("x");
        assertThat(ladder.get(0).count()).isEqualTo(2);
        assertThat(ladder.get(1).words()).containsExactly("x", "x");
        assertThat(ladder.get(2).text()).isEqualTo("xiexie");
        assertThat(ladder.toString()).doesNotContain("谢");
    }

    @Test
    void pinyinIsComparedAsItIsTyped() {
        assertThat(Pinyin.typed("Xiè xie")).isEqualTo("xiexie");
        assertThat(Pinyin.typed("lǜ")).isEqualTo("lv");
        assertThat(Pinyin.typed("nü3")).isEqualTo("nv");
        // "ü" typed or pasted as "u" with a combining diaeresis (and tone mark) is the same letter.
        assertThat(Pinyin.typed("nu\u0308\u030c")).isEqualTo("nv");
        assertThat(Pinyin.typed("Lu\u0308")).isEqualTo("lv");
        assertThat(Pinyin.typed("ｘｉè　ｘｉｅ")).isEqualTo("xiexie");
        // The round a and g of a pinyin font, with their tone marks.
        assertThat(Pinyin.typed("ch\u0251\u0301")).isEqualTo("cha");
        assertThat(Pinyin.typed("n\u01d0 h\u0251\u030co")).isEqualTo("nihao");
        assertThat(Pinyin.typed("\u0261\u01d2u")).isEqualTo("gou");
        assertThat(Pinyin.typed("ＮÜ")).isEqualTo("nv");
        assertThat(Pinyin.syllables("duìbuqǐ")).containsExactly("dui", "bu", "qi");
        assertThat(Pinyin.syllables("shàngbān")).containsExactly("shang", "ban");
        assertThat(Pinyin.syllables("nǐ hǎo")).containsExactly("ni", "hao");
        assertThat(Pinyin.syllables("xi1an1")).containsExactly("xi", "an");
        assertThat(Pinyin.syllables("ｘｉ１ａｎ１")).containsExactly("xi", "an");
        assertThat(Pinyin.syllables("Ｘｉ＇ａｎ")).containsExactly("xi", "an");
        assertThat(Pinyin.syllables("xian1")).containsExactly("xian");
        assertThat(Pinyin.initial("zhong")).isEqualTo("zh");
        assertThat(Pinyin.initial("ai")).isEmpty();
    }

    @Test
    void hintsNeverLeakOneCharacterAnswersOrPinyinToneMarks() {
        GradableItem singleCharEnglish = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.MEANING, "What does 我 mean?",
                "我", "wǒ", null, null,
                List.of(new ChoiceOptionDto("I", null), new ChoiceOptionDto("You", null), new ChoiceOptionDto("He", null)),
                List.of(), "I", null);
        assertThat(HintBuilder.ladder(singleCharEnglish)).extracting(HintDto.Step::kind).containsExactly("RULE_OUT");

        GradableItem pinyinTwoLetters = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.PINYIN, "Pick the pinyin",
                "爱", null, "to love", null,
                List.of(new ChoiceOptionDto("ài", null), new ChoiceOptionDto("èi", null), new ChoiceOptionDto("ào", null)),
                List.of(), "ài", null);
        List<HintDto.Step> pinyinLadder = HintBuilder.ladder(pinyinTwoLetters);
        assertThat(pinyinLadder).extracting(HintDto.Step::kind).containsExactly("RULE_OUT", "FIRST_SOUND");
        assertThat(pinyinLadder.get(1).text()).isEqualTo("a");

        GradableItem pinyinSingleLetter = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.PINYIN, "Pick the pinyin",
                "饿", null, "hungry", null,
                List.of(new ChoiceOptionDto("è", null), new ChoiceOptionDto("é", null), new ChoiceOptionDto("ě", null)),
                List.of(), "è", null);
        assertThat(HintBuilder.ladder(pinyinSingleLetter)).extracting(HintDto.Step::kind).containsExactly("RULE_OUT");
    }
}
