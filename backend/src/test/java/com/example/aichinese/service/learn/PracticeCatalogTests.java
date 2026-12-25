package com.example.aichinese.service.learn;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.dto.learn.PracticeItemDto;
import com.example.aichinese.dto.learn.PracticeSetRequest;
import com.example.aichinese.entity.DragDropActivity;
import com.example.aichinese.entity.DragDropItem;
import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.MatchingGameItem;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearningStage;
import com.example.aichinese.repository.DragDropItemRepository;
import com.example.aichinese.repository.FlashcardItemRepository;
import com.example.aichinese.repository.MatchingGameItemRepository;
import com.example.aichinese.service.learn.PracticeCatalog.Item;
import com.example.aichinese.service.learn.PracticeCatalog.SetContent;

import jakarta.persistence.EntityManager;

/** Authoring validation and Revision-review question generation rules of {@link PracticeCatalog}. */
class PracticeCatalogTests {

    private final DragDropItemRepository dragItems = mock(DragDropItemRepository.class);
    private final MatchingGameItemRepository matchingItemRepository = mock(MatchingGameItemRepository.class);
    private final PracticeCatalog catalog = new PracticeCatalog(
            mock(EntityManager.class),
            mock(FlashcardItemRepository.class),
            dragItems,
            matchingItemRepository);

    @Test
    void anEditedCardCannotTakeTheKeyOfAnUnchangedCardWithTheSameAnswer() {
        Item unchanged = item("a", "茶", "chá", "tea");
        Item edited = item("b", "茶", null, "tea");
        Item deleted = item("c", "米", "mǐ", "rice");
        List<Item> remaining = new ArrayList<>(List.of(unchanged, deleted, edited));
        var revised = PracticeItemDto.flashcard("茶", "chá", "Tea!", "喝茶", "Drink tea");

        List<Item> aligned = ChildRows.alignPractice(remaining, List.of(revised, unchanged.data(), revised), Item::data);

        assertThat(aligned).containsExactly(edited, unchanged, null);
        assertThat(remaining).containsExactly(deleted);
    }

    @Test
    void matchingValidationRequiresAtLeastTwoDistinctPairs() {
        PracticeItemDto onePair = PracticeItemDto.word("你好", "nǐ hǎo", "hello");
        PracticeItemDto duplicateMeaning = PracticeItemDto.word("您好", "nín hǎo", "Hello!");

        assertHttpError(() -> catalog.update(new MatchingGame(),
                new PracticeSetRequest("Pairs", LearningStage.GUIDED, 1, List.of(onePair), null, List.of())),
                400, "Add at least 2 pairs.");
        assertHttpError(() -> catalog.update(new MatchingGame(),
                new PracticeSetRequest("Pairs", LearningStage.GUIDED, 1, List.of(onePair, duplicateMeaning), null,
                        List.of())),
                400, "Each pair needs a different meaning.");
    }

    @Test
    void matchingItemsCapDistractorChoicesToThreeAndShuffleDeterministically() {
        MatchingGame game = new MatchingGame();
        game.setId(9L);
        List<MatchingGameItem> pairs = List.of(
                pair(1L, "一", "yī", "one"),
                pair(2L, "二", "èr", "two"),
                pair(3L, "三", "sān", "three"),
                pair(4L, "四", "sì", "four"),
                pair(5L, "五", "wǔ", "five"),
                pair(6L, "六", "liù", "six"));
        when(matchingItemRepository.findInDisplayOrder(9L)).thenReturn(pairs);

        List<Item> items = catalog.content(game).items();
        List<Item> repeated = catalog.content(game).items();

        assertThat(items).hasSize(6);
        for (int index = 0; index < items.size(); index++) {
            Item item = items.get(index);
            List<String> texts = item.gradable().options().stream().map(ChoiceOptionDto::text).toList();
            List<String> repeatedTexts = repeated.get(index).gradable().options().stream().map(ChoiceOptionDto::text).toList();
            assertThat(texts).hasSize(4).contains(item.data().meaning()).doesNotHaveDuplicates().isEqualTo(repeatedTexts);
        }
    }

    @Test
    void revisionNeverUsesAnotherMeaningOfTheSameFlashcardPromptAsADistractor() {
        Item flower = new Item("1", PracticeItemDto.word("花", "huā", "flower"), null);
        Item spend = new Item("2", PracticeItemDto.word("花", "Huā", "to spend"), null);
        Item synonym = new Item("3", PracticeItemDto.word("花费", "huāfèi", "To spend!"), null);
        Item water = new Item("4", PracticeItemDto.word("水", "shuǐ", "water"), null);
        SetContent content = new SetContent(List.of(flower, spend, synonym, water), null, null);
        assertThat(PracticeCatalog.flashcardQuestion(content, flower).options())
                .extracting(ChoiceOptionDto::text).containsExactlyInAnyOrder("flower", "water");
        assertThat(PracticeCatalog.flashcardQuestion(content, spend).options())
                .extracting(ChoiceOptionDto::text).containsExactlyInAnyOrder("to spend", "water");
        var ambiguous = new PracticeSetRequest("Flowers", LearningStage.GUIDED, 1,
                List.of(flower.data(), spend.data(), synonym.data()), null, List.of());
        assertHttpError(() -> catalog.update(new Flashcard(), ambiguous),
                400, "Add a different word and meaning so each card has a wrong option for Revision.");
    }

    @Test
    void flashcardValidationRequiresAtLeastTwoDistinctMeanings() {
        PracticeItemDto first = PracticeItemDto.word("你好", "nǐ hǎo", "hello");
        PracticeItemDto sameMeaning = PracticeItemDto.word("您好", "nín hǎo", "Hello!");
        var oneCard = new PracticeSetRequest("Solo", LearningStage.GUIDED, 1, List.of(first), null, List.of());
        var duplicateMeaning = new PracticeSetRequest(
                "Dup", LearningStage.GUIDED, 1, List.of(first, sameMeaning), null, List.of());

        assertHttpError(() -> catalog.update(new Flashcard(), oneCard),
                400, "Add at least 2 cards with different meanings.");
        assertHttpError(() -> catalog.update(new Flashcard(), duplicateMeaning),
                400, "Add at least 2 cards with different meanings.");
    }

    @Test
    void tracingCountsOnlyBaseCharactersAndKeepsTheAuthoredForms() {
        var invisible = PracticeItemDto.word("\u200B\u202E\uFE0F", null, null);
        var empty = new PracticeSetRequest("Trace", LearningStage.GUIDED, 1, List.of(invisible), 1, List.of());
        assertHttpError(() -> catalog.update(new TracingExercise(), empty), 400, "Add the characters to write.");

        var item = PracticeItemDto.word("中\uFE0F\u200B𠀀\uDB40\uDD00 文", null, null);
        var set = new TracingExercise();
        catalog.update(set, new PracticeSetRequest("Trace", LearningStage.GUIDED, 1, List.of(item), 10, List.of(4, 2, 4)));
        assertThat(set.getTargetCharacter()).isEqualTo(item.hanzi());
        assertThat(catalog.content(set).characterStrokes()).containsExactly(4, 2, 4);
    }

    @Test
    void tracingValidationEnforcesPerCharacterStrokeBoundsEvenWithoutPerCharacterList() {
        PracticeItemDto twoChars = PracticeItemDto.word("你好", "nǐ hǎo", "hello");
        var tooFew = new PracticeSetRequest("Trace", LearningStage.GUIDED, 1, List.of(twoChars), 1, List.of());
        var tooMany = new PracticeSetRequest("Trace", LearningStage.GUIDED, 1, List.of(twoChars), 121, List.of());

        assertHttpError(() -> catalog.update(new TracingExercise(), tooFew),
                400, "Each character needs 1 to 60 strokes.");
        assertHttpError(() -> catalog.update(new TracingExercise(), tooMany),
                400, "Each character needs 1 to 60 strokes.");
    }

    @Test
    void multiMeaningFlashcardSetBuildsChoiceQuestionWithAudioText() {
        Item first = item("10", "你好", "nǐ hǎo", "hello");
        Item second = item("11", "谢谢", "xièxie", "thank you");
        GradableItem question = PracticeCatalog.flashcardQuestion(
                new SetContent(List.of(first, item("12", "您好", "nín hǎo", "Hello!"), second), null, null), first);

        assertThat(question.answerKind()).isEqualTo(AnswerKind.CHOICE);
        assertThat(question.options()).extracting(ChoiceOptionDto::text).containsExactlyInAnyOrder("hello", "thank you");
        assertThat(question.audioText()).isEqualTo("你好");
    }

    @Test
    void twoChoiceReviewsCanPutTheAnswerInEitherPosition() {
        Item other = item("0", "谢谢", "xièxie", "thank you");
        var positions = IntStream.rangeClosed(1, 32).mapToObj(id -> {
            Item card = item(Integer.toString(id), "你好", "nǐ hǎo", "hello");
            SetContent content = new SetContent(List.of(card, other), null, null);
            var question = PracticeCatalog.flashcardQuestion(content, card);
            assertThat(PracticeCatalog.flashcardQuestion(content, card)).isEqualTo(question);
            return LearnAnswers.indexOf(question.options(), question.answer());
        });
        assertThat(positions).containsOnly(0, 1);
    }

    @Test
    void aSentenceDoesNotStartWithItsAnswerEvenWhenOnlyTheDistractorsMoved() {
        DragDropActivity activity = new DragDropActivity();
        activity.setId(9L);
        DragDropItem sentence = new DragDropItem();
        sentence.setDragText("我 来");
        sentence.setDistractors("你 他");
        when(dragItems.findInDisplayOrder(9L)).thenReturn(List.of(sentence));
        for (long id = 1; id <= 64; id++) {
            sentence.setId(id);
            Item item = catalog.content(activity).items().getFirst();
            var tiles = item.gradable().tiles();
            assertThat(tiles).containsExactlyInAnyOrder("我", "来", "你", "他");
            assertThat(tiles.subList(0, 2)).isNotEqualTo(List.of("我", "来"));
            assertThat(item.gradable().tiles()).isEqualTo(tiles);
        }
    }

    private static Item item(String key, String hanzi, String pinyin, String meaning) {
        return new Item(key, PracticeItemDto.word(hanzi, pinyin, meaning), null);
    }

    private static MatchingGameItem pair(long id, String hanzi, String pinyin, String meaning) {
        MatchingGameItem item = new MatchingGameItem();
        item.setId(id);
        item.setLeftText(hanzi);
        item.setPinyin(pinyin);
        item.setRightText(meaning);
        return item;
    }
}
