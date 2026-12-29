package com.example.aichinese.service.learn;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.dto.learn.HintDto.Kind;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearnQuestionType;

/** Hint ladders are written from the answer key: never wrong, and the answer is never ruled out or named early. */
class HintBuilderTests {

    /** The answers of a choice, without pinyin of their own. */
    private static List<ChoiceOptionDto> options(String... texts) {
        return Stream.of(texts).map(text -> new ChoiceOptionDto(text, null)).toList();
    }

    /** A choice that lists its answer in two spellings. Both earn credit. */
    private static GradableItem quiz(String explanation) {
        return new GradableItem(AnswerKind.CHOICE, null, "What does 菜单 mean?", "菜单", "càidān", null, null,
                options("Bill", "Menu", "Rice", "Cup", "MENU"), List.of(), "Menu", explanation);
    }

    /** The clue an explanation gives once the answer is left out of it. */
    private static String maskedClue(String explanation, ChoiceOptionDto answer) {
        GradableItem item = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.MEANING, null, null, null, null, null,
                List.of(answer), List.of(), answer.text(), explanation);
        return HintBuilder.maskedExplanation(item, answer);
    }

    @Test
    void aChoiceRulesOutOneAnswerThenGivesAClue() {
        List<HintDto.Step> ladder = HintBuilder.ladder(quiz("菜单 (càidān) is the menu at a restaurant."));
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly(Kind.RULE_OUT, Kind.CLUE);
        assertThat(ladder.get(0).ruledOut()).containsExactly("Cup");
        assertThat(ladder.get(1).text()).isEqualTo("菜单 (càidān) is the ___ at a restaurant.");
    }

    /** A hint is one step: the rung the level reaches, with what the lighter rungs rule out. */
    @Test
    void aSingleHintIsTheRungOfTheLevelsDepthWithTheAnswersRuledOutBeforeIt() {
        GradableItem item = quiz("菜单 (càidān) is the menu at a restaurant.");
        var ladder = HintBuilder.ladder(item);
        HintDto.Step deep = HintBuilder.single(ladder, 2);
        assertThat(deep.kind()).isEqualTo(Kind.CLUE);
        assertThat(deep.text()).isEqualTo("菜单 (càidān) is the ___ at a restaurant.");
        assertThat(deep.ruledOut()).containsExactly("Cup");

        HintDto.Step nudge = HintBuilder.single(ladder, 1);
        assertThat(nudge.kind()).isEqualTo(Kind.RULE_OUT);

        // A ladder shorter than the depth gives its last rung; an empty one gives none.
        assertThat(HintBuilder.single(HintBuilder.pairLadder(item), 2).kind()).isEqualTo(Kind.PAIR);
        assertThat(HintBuilder.single(List.of(), 2)).isNull();
    }

    @Test
    void withoutAnExplanationTheClueIsTheFirstLetterOfTheAnswerInUpperCase() {
        HintDto.Step clue = HintBuilder.single(HintBuilder.ladder(quiz(null)), 2);
        assertThat(clue.kind()).isEqualTo(Kind.FIRST_LETTER);
        assertThat(clue.words()).containsExactly("M");
        // A letter stored as two Java chars is one letter too.
        String deseret = "𐐨𐑌";
        GradableItem supplementary = new GradableItem(AnswerKind.CHOICE, null, "Choose a word", null, null,
                null, null, options(deseret, "other"), List.of(), deseret, null);
        HintDto.Step initial = HintBuilder.single(HintBuilder.ladder(supplementary), 1);
        assertThat(initial.kind()).isEqualTo(Kind.FIRST_LETTER);
        assertThat(initial.words()).containsExactly("𐐀");
    }

    @Test
    void anExplanationThatDoesNotNameTheAnswerIsNotUsedAsAClue() {
        GradableItem item = quiz("You read it on the wall of a café.");
        assertThat(HintBuilder.ladder(item).get(1).kind()).isEqualTo(Kind.FIRST_LETTER);
    }

    @Test
    void anExplanationThatOnlyRepeatsThePromptFallsBackToTheFirstLetter() {
        GradableItem meaningQuestion = new GradableItem(
                AnswerKind.CHOICE, LearnQuestionType.MEANING, "What does 茶 mean?",
                "茶", "chá", null, null, options("Tea", "Water", "Coffee", "Milk"),
                List.of(), "Tea", "茶 (chá) means “Tea”.");
        assertThat(HintBuilder.ladder(meaningQuestion).get(1).kind()).isEqualTo(Kind.FIRST_LETTER);

        // One that says more is the clue, without the characters asked for or their pinyin.
        GradableItem hanziQuestion = new GradableItem(
                AnswerKind.CHOICE, LearnQuestionType.HANZI, "Choose the Hanzi for library.",
                "图书馆", "túshūguǎn", "library", null, options("图书馆", "食堂", "教室", "宿舍"),
                List.of(), "图书馆", "“library” is 图书馆 (túshūguǎn) where books are kept.");
        HintDto.Step clue = HintBuilder.ladder(hanziQuestion).get(1);
        assertThat(clue.kind()).isEqualTo(Kind.CLUE);
        assertThat(clue.text()).doesNotContain("图书馆").doesNotContain("túshūguǎn");
    }

    /** An answer or its pinyin written with a capital beyond ASCII ("CAFÉ", "Ài") is still left out of the clue. */
    @Test
    void theClueLeavesOutTheAnswerAndItsPinyinWhateverTheirCase() {
        assertThat(maskedClue("CAFÉ is where you drink a coffee.", new ChoiceOptionDto("Café", null)))
                .isEqualTo("___ is where you drink a coffee.");
        assertThat(maskedClue("Ài (爱) is what you feel for your family.", new ChoiceOptionDto("爱", "ài")))
                .isEqualTo("___ (___) is what you feel for your family.");
        // A question that asks for the characters has the pinyin of its answer, perhaps written in another way.
        ChoiceOptionDto greeting = new ChoiceOptionDto("你好", "nǐ hǎo");
        GradableItem characters = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.HANZI, null, "你好", "ní hǎo", "Hello",
                null, List.of(greeting), List.of(), "你好", "你好 (nǐ hǎo / ní hǎo) is the everyday greeting.");
        assertThat(HintBuilder.maskedExplanation(characters, greeting))
                .isEqualTo("___ (___ / ___) is the everyday greeting.");
    }

    @Test
    void aClueMasksEveryEquivalentSpellingOfTheAnswerAndItsPinyin() {
        assertThat(maskedClue("爱 (a\u0300i) is what you feel for your family.", new ChoiceOptionDto("爱", "ài")))
                .isEqualTo("___ (___) is what you feel for your family.");
        assertThat(maskedClue("Café and Cafe\u0301 refer to a place to drink coffee.",
                new ChoiceOptionDto("Cafe\u0301", null)))
                .isEqualTo("___ and ___ refer to a place to drink coffee.");
        assertThat(maskedClue("Menu or Ｍｅｎｕ lists what you can order.", new ChoiceOptionDto("Menu", null)))
                .isEqualTo("___ or ___ lists what you can order.");
    }

    @Test
    void aClueMasksWordsNextToHanziAndPreservesLongerWords() {
        assertThat(maskedClue("Menu\nmeans 菜单. 请看Me\u200Bnu选择菜品, not submenu.", new ChoiceOptionDto("Menu", null)))
                .isEqualTo("___ means 菜单. 请看___选择菜品, not submenu.");
    }

    @Test
    void anInitialThatIsTheEntireAnswerFallsBackToAPartialHint() {
        var listening = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.LISTEN_CHOOSE, null,
                null, null, null, "啊", options("a", "o"), List.of(), "a", null);
        assertThat(HintBuilder.ladder(listening)).extracting(HintDto.Step::kind).containsExactly(Kind.LISTEN_SLOW);

        var initial = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.PINYIN, "Choose the initial",
                "上", null, null, null, options("sh", "zh"), List.of(), "sh", null);
        assertThat(HintBuilder.ladder(initial)).singleElement().satisfies(step -> {
            assertThat(step.kind()).isEqualTo(Kind.FIRST_LETTER);
            assertThat(step.words()).containsExactly("S");
        });
    }

    @Test
    void listeningStartsWithTheSoundToListenFor() {
        List<ChoiceOptionDto> options = List.of(
                new ChoiceOptionDto("一杯茶", "yì bēi chá"), new ChoiceOptionDto("一碗米饭", "yì wǎn mǐfàn"),
                new ChoiceOptionDto("两杯咖啡", "liǎng bēi kāfēi"));
        GradableItem item = new GradableItem(AnswerKind.CHOICE, null, "Which phrase did you hear?", null, null, null,
                "两杯咖啡", options, List.of(), "两杯咖啡", null);
        List<HintDto.Step> ladder = HintBuilder.ladder(item);
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly(Kind.FIRST_SOUND, Kind.RULE_OUT);
        assertThat(ladder.get(0).text()).isEqualTo("l");
        // The deeper hint of a beginner says no less: the same sound, with an answer ruled out.
        HintDto.Step deep = HintBuilder.single(ladder, 2);
        assertThat(deep.kind()).isEqualTo(Kind.FIRST_SOUND);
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
        assertThat(HintBuilder.ladder(item)).extracting(HintDto.Step::kind).containsExactly(Kind.RULE_OUT);
    }

    /** "The answer starts with m" fits mā, mǎ and mà alike, so such a clue is left out. */
    @Test
    void aSoundOrLetterThatEveryOpenAnswerSharesIsNoClue() {
        GradableItem pinyin = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.PINYIN, null, "妈", null, null,
                null, options("mǎ", "mā", "mà"), List.of(), "mā", null);
        assertThat(HintBuilder.ladder(pinyin)).extracting(HintDto.Step::kind).containsExactly(Kind.RULE_OUT);

        // "rice" is ruled out first; "T" then still fits both answers that are left.
        GradableItem meaning = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.MEANING, null, "喝", "hē", null,
                null, options("to drink", "to look", "rice"), List.of(), "to drink", null);
        assertThat(HintBuilder.ladder(meaning)).extracting(HintDto.Step::kind).containsExactly(Kind.RULE_OUT);
    }

    /** A typed word in Revision: every look-alike starts with the same sound, so the hint leaves two of them. */
    @Test
    void theSharedSoundOfATypedWordsLookAlikesIsNoClue() {
        GradableItem typed = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.HANZI, null, "谢谢", "xièxie",
                "Thank you", null, options("谢", "谢谢", "写写", "歇歇"), List.of(), "谢谢", null);
        List<HintDto.Step> ladder = HintBuilder.ladder(typed);
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly(Kind.RULE_OUT, Kind.TWO_LEFT);
        HintDto.Step deep = HintBuilder.single(ladder, 2);
        assertThat(deep.words()).containsExactly("谢", "谢谢");
        // An answer ruled out by both rungs is named once.
        assertThat(deep.ruledOut()).containsExactlyInAnyOrder("写写", "歇歇");
    }

    @Test
    void practiceListeningWithEnglishOptionsDoesNotTreatEnglishAsPinyin() {
        List<ChoiceOptionDto> options = options("Hot", "Cold", "Windy");
        GradableItem withExplanation = new GradableItem(AnswerKind.CHOICE, null, "What is the weather like?",
                null, null, null, "今天很热。", options, List.of(), "Hot", "热 (rè) means hot outside today.");
        List<HintDto.Step> explainedLadder = HintBuilder.ladder(withExplanation);
        assertThat(explainedLadder).extracting(HintDto.Step::kind).containsExactly(Kind.CLUE, Kind.RULE_OUT);
        assertThat(explainedLadder.get(0).text()).isEqualTo("热 (rè) means ___ outside today.");

        GradableItem withoutExplanation = new GradableItem(AnswerKind.CHOICE, null, "What is the weather like?",
                null, null, null, "今天很热。", options, List.of(), "Hot", null);
        List<HintDto.Step> letterLadder = HintBuilder.ladder(withoutExplanation);
        assertThat(letterLadder).extracting(HintDto.Step::kind).containsExactly(Kind.FIRST_LETTER, Kind.RULE_OUT);
        assertThat(letterLadder.get(0).words()).containsExactly("H");
    }

    @Test
    void learnListenChooseWithPinyinTextOptionsStillGivesFirstSound() {
        GradableItem item = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.LISTEN_CHOOSE, null,
                null, null, null, "山", options("shān", "sān", "shāng"), List.of(), "shān", null);
        List<HintDto.Step> ladder = HintBuilder.ladder(item);
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly(Kind.FIRST_SOUND, Kind.RULE_OUT);
        assertThat(ladder.get(0).text()).isEqualTo("sh");
    }

    @Test
    void twoOptionHanziListeningWithoutPinyinOrExplanationStillProvidesAFallbackHint() {
        GradableItem multiChar = new GradableItem(AnswerKind.CHOICE, null, "Which phrase did you hear?",
                null, null, null, "一杯茶", options("一杯茶", "两杯咖啡"), List.of(), "一杯茶", null);
        List<HintDto.Step> multiLadder = HintBuilder.ladder(multiChar);
        assertThat(multiLadder).extracting(HintDto.Step::kind).containsExactly(Kind.FIRST_LETTER);
        assertThat(multiLadder.get(0).words()).containsExactly("一");

        GradableItem singleChar = new GradableItem(AnswerKind.CHOICE, null, "Which character did you hear?",
                null, null, null, "茶", options("茶", "水"), List.of(), "茶", null);
        List<HintDto.Step> singleLadder = HintBuilder.ladder(singleChar);
        assertThat(singleLadder).extracting(HintDto.Step::kind).containsExactly(Kind.LISTEN_SLOW);
    }

    /** Of two answers none can be ruled out, so a letter that both begin with would be a hint that says nothing. */
    @Test
    void aLetterThatBothOfTwoAnswersShareIsNoHint() {
        GradableItem alike = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.MEANING, null, "喝", "hē", null,
                null, options("to drink", "to look"), List.of(), "to drink", null);
        assertThat(HintBuilder.ladder(alike)).isEmpty();

        GradableItem apart = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.MEANING, null, "喝", "hē", null,
                null, options("to drink", "rice"), List.of(), "to drink", null);
        assertThat(HintBuilder.ladder(apart)).singleElement().satisfies(step -> {
            assertThat(step.kind()).isEqualTo(Kind.FIRST_LETTER);
            assertThat(step.words()).containsExactly("T");
        });
    }

    @Test
    void aRecordingWithTwoAnswersThatStartAlikeIsExplainedOrHeardAgain() {
        List<ChoiceOptionDto> options = List.of(
                new ChoiceOptionDto("一杯茶", "yì bēi chá"), new ChoiceOptionDto("一碗米饭", "yì wǎn mǐfàn"));
        GradableItem plain = new GradableItem(AnswerKind.CHOICE, null, "Which phrase did you hear?", null, null, null,
                "一杯茶", options, List.of(), "一杯茶", null);
        assertThat(HintBuilder.ladder(plain)).extracting(HintDto.Step::kind).containsExactly(Kind.LISTEN_SLOW);

        GradableItem explained = new GradableItem(AnswerKind.CHOICE, null, "Which phrase did you hear?", null, null,
                null, "一杯茶", options, List.of(), "一杯茶", "一杯茶 (yì bēi chá) is something to drink.");
        assertThat(HintBuilder.ladder(explained)).singleElement().satisfies(step -> {
            assertThat(step.kind()).isEqualTo(Kind.CLUE);
            assertThat(step.text()).isEqualTo("___ (___) is something to drink.");
        });
    }

    @Test
    void aSentenceGivesItsFirstWordThenTheWordsThatDoNotBelong() {
        GradableItem item = new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD, null, "我去图书馆看看",
                "Wǒ qù túshūguǎn kànkan.", "I'll go have a look at the library.", null, List.of(),
                List.of("看", "吃饭", "去", "看", "我", "学校", "看", "图书馆"), "我 去 图书馆 看 看", null);
        List<HintDto.Step> ladder = HintBuilder.ladder(item);
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly(Kind.FIRST_TILE, Kind.LEAVE_OUT);
        assertThat(ladder.get(0).words()).containsExactly("我");
        assertThat(ladder.get(1).words()).containsExactlyInAnyOrder("吃饭", "学校");
        assertThat(HintBuilder.single(ladder, 2).ruledOut()).containsExactlyInAnyOrder("吃饭", "学校");
    }

    /** Every tile belongs to the answer, so there is none to leave out. */
    @Test
    void aSentenceWithoutSpareTilesGivesItsSecondWordInstead() {
        GradableItem item = new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD, null, "我明天去学校",
                null, null, null, List.of(), List.of("去", "学校", "我", "明天"), "我 明天 去 学校", null);
        assertThat(HintBuilder.ladder(item)).extracting(HintDto.Step::kind, HintDto.Step::words).containsExactly(
                tuple(Kind.FIRST_TILE, List.of("我")),
                tuple(Kind.ORDER_START, List.of("我", "明天")));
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
        assertThat(ladder).extracting(HintDto.Step::kind).containsExactly(Kind.FIRST_SOUND, Kind.INITIALS);
        assertThat(ladder.get(0).text()).isEqualTo("x");
        assertThat(ladder.get(0).count()).isEqualTo(2);
        assertThat(ladder.get(1).words()).containsExactly("x", "x");
        assertThat(ladder.toString()).doesNotContain("谢");
    }

    /** One syllable has no more initials to give, so the deeper hint is what to type. */
    @Test
    void typingAWordOfOneSyllableEndsWithItsPinyin() {
        GradableItem item = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.HANZI, null, "茶", "chá", "tea", null,
                List.of(new ChoiceOptionDto("茶", "chá"), new ChoiceOptionDto("查", null)), List.of(), "茶", null);
        assertThat(HintBuilder.typingLadder(item)).extracting(HintDto.Step::kind, HintDto.Step::text).containsExactly(
                tuple(Kind.FIRST_SOUND, "ch"), tuple(Kind.TYPE_THIS, "cha"));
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
    }

    @Test
    void pinyinIsSplitIntoSyllablesThatEachHaveAFirstSound() {
        assertThat(Pinyin.syllables("duìbuqǐ")).containsExactly("dui", "bu", "qi");
        assertThat(Pinyin.syllables("shàngbān")).containsExactly("shang", "ban");
        assertThat(Pinyin.syllables("nǐ hǎo")).containsExactly("ni", "hao");
        assertThat(Pinyin.syllables("xi1an1")).containsExactly("xi", "an");
        assertThat(Pinyin.syllables("ｘｉ１ａｎ１")).containsExactly("xi", "an");
        assertThat(Pinyin.syllables("Ｘｉ＇ａｎ")).containsExactly("xi", "an");
        assertThat(Pinyin.syllables("xian1")).containsExactly("xian");
        assertThat(Pinyin.firstSound("zhong")).isEqualTo("zh");
        assertThat(Pinyin.firstSound("ai")).isEqualTo("a");
    }

    @Test
    void hintsNeverLeakOneCharacterAnswersOrPinyinToneMarks() {
        GradableItem singleCharEnglish = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.MEANING, "What does 我 mean?",
                "我", "wǒ", null, null, options("I", "You", "He"), List.of(), "I", null);
        assertThat(HintBuilder.ladder(singleCharEnglish)).extracting(HintDto.Step::kind).containsExactly(Kind.RULE_OUT);
        // With a full stop it is still an answer of one letter.
        GradableItem withFullStop = new GradableItem(AnswerKind.CHOICE, null, "Choose a word",
                null, null, null, null, options("I.", "Other"), List.of(), "I.", null);
        assertThat(HintBuilder.ladder(withFullStop)).isEmpty();

        GradableItem pinyinTwoLetters = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.PINYIN, "Pick the pinyin",
                "爱", null, "to love", null, options("ài", "èi", "ào"), List.of(), "ài", null);
        List<HintDto.Step> pinyinLadder = HintBuilder.ladder(pinyinTwoLetters);
        assertThat(pinyinLadder).extracting(HintDto.Step::kind).containsExactly(Kind.RULE_OUT, Kind.FIRST_SOUND);
        assertThat(pinyinLadder.get(1).text()).isEqualTo("a");

        GradableItem pinyinSingleLetter = new GradableItem(AnswerKind.CHOICE, LearnQuestionType.PINYIN, "Pick the pinyin",
                "饿", null, "hungry", null, options("è", "é", "ě"), List.of(), "è", null);
        assertThat(HintBuilder.ladder(pinyinSingleLetter)).extracting(HintDto.Step::kind).containsExactly(Kind.RULE_OUT);
    }
}
