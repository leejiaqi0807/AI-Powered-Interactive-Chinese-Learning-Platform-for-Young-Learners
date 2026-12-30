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
import com.example.aichinese.entity.FlashcardItem;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.MatchingGameItem;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearningStage;
import com.example.aichinese.repository.DragDropItemRepository;
import com.example.aichinese.repository.FlashcardItemRepository;
import com.example.aichinese.repository.MatchingGameItemRepository;
import com.example.aichinese.service.learn.PracticeCatalog.Item;

import jakarta.persistence.EntityManager;

/** Authoring validation and Revision-review question generation rules of {@link PracticeCatalog}. */
class PracticeCatalogTests {

    private final FlashcardItemRepository cardRepository = mock(FlashcardItemRepository.class);
    private final DragDropItemRepository dragItems = mock(DragDropItemRepository.class);
    private final MatchingGameItemRepository matchingItemRepository = mock(MatchingGameItemRepository.class);
    private final PracticeCatalog catalog = new PracticeCatalog(
            mock(EntityManager.class),
            cardRepository,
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

        assertHttpError(() -> catalog.update(new MatchingGame(), request(onePair)), 400, "Add at least 2 pairs.");
        assertHttpError(() -> catalog.update(new MatchingGame(), request(onePair, duplicateMeaning)),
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
        PracticeItemDto flower = PracticeItemDto.word("花", "huā", "flower");
        PracticeItemDto spend = PracticeItemDto.word("花", "Huā", "to spend");
        PracticeItemDto synonym = PracticeItemDto.word("花费", "huāfèi", "To spend!");
        PracticeItemDto water = PracticeItemDto.word("水", "shuǐ", "water");
        var cards = List.of(flower, spend, synonym, water);
        assertThat(PracticeCatalog.flashcardQuestion("1", flower, cards).options())
                .extracting(ChoiceOptionDto::text).containsExactlyInAnyOrder("flower", "water");
        assertThat(PracticeCatalog.flashcardQuestion("2", spend, cards).options())
                .extracting(ChoiceOptionDto::text).containsExactlyInAnyOrder("to spend", "water");
        assertHttpError(() -> catalog.update(new Flashcard(), request(flower, spend, synonym)),
                400, "Add a different word and meaning so each card has a wrong option for Revision.");
    }

    @Test
    void flashcardValidationRequiresAtLeastTwoDistinctMeanings() {
        PracticeItemDto first = PracticeItemDto.word("你好", "nǐ hǎo", "hello");
        PracticeItemDto sameMeaning = PracticeItemDto.word("您好", "nín hǎo", "Hello!");

        for (var tooFew : List.of(request(first), request(first, sameMeaning))) {
            assertHttpError(() -> catalog.update(new Flashcard(), tooFew),
                    400, "Add at least 2 cards with different meanings.");
        }
    }

    @Test
    void tracingCountsOnlyBaseCharactersAndKeepsTheAuthoredForms() {
        assertHttpError(() -> catalog.update(new TracingExercise(), tracing("\u200B\u202E\uFE0F", 1)),
                400, "Add the characters to write.");
        assertHttpError(() -> catalog.update(new TracingExercise(), tracing("\u3164", 1)),
                400, "Add the characters to write.");

        String characters = "中\uFE0F\u200B𠀀\uDB40\uDD00 文";
        var set = new TracingExercise();
        catalog.update(set, tracing(characters, 10, 4, 2, 4));
        assertThat(set.getTargetCharacter()).isEqualTo(characters);
        assertThat(catalog.content(set).characterStrokes()).containsExactly(4, 2, 4);
    }

    @Test
    void tracingValidationEnforcesPerCharacterStrokeBoundsEvenWithoutPerCharacterList() {
        for (int strokes : List.of(1, 121)) {
            assertHttpError(() -> catalog.update(new TracingExercise(), tracing("你好", strokes)),
                    400, "Each character needs 1 to 60 strokes.");
        }
    }

    @Test
    void multiMeaningFlashcardSetBuildsChoiceQuestionWithAudioText() {
        Flashcard set = new Flashcard();
        set.setId(9L);
        List<FlashcardItem> cards = List.of(card(10L, "你好", "nǐ hǎo", "hello"), card(12L, "您好", "nín hǎo", "Hello!"),
                card(11L, "谢谢", "xièxie", "thank you"));
        when(cardRepository.findInDisplayOrder(9L)).thenReturn(cards);
        GradableItem question = catalog.content(set).items().getFirst().gradable();

        assertThat(question.answerKind()).isEqualTo(AnswerKind.CHOICE);
        assertThat(question.options()).extracting(ChoiceOptionDto::text).containsExactlyInAnyOrder("hello", "thank you");
        assertThat(question.audioText()).isEqualTo("你好");
    }

    @Test
    void twoChoiceReviewsCanPutTheAnswerInEitherPosition() {
        PracticeItemDto card = PracticeItemDto.word("你好", "nǐ hǎo", "hello");
        var cards = List.of(card, PracticeItemDto.word("谢谢", "xièxie", "thank you"));
        var positions = IntStream.rangeClosed(1, 32).mapToObj(Integer::toString).map(key -> {
            var question = PracticeCatalog.flashcardQuestion(key, card, cards);
            assertThat(PracticeCatalog.flashcardQuestion(key, card, cards)).isEqualTo(question);
            return LearnAnswers.indexOf(question.options(), question.answer());
        });
        assertThat(positions).containsOnly(0, 1);
    }

    @Test
    void anInvisibleTileDoesNotCountTowardsTheMinimumOrChangeTheRightAnswer() {
        var invalid = PracticeItemDto.word("茶 \u200B", null, "Tea");
        assertHttpError(() -> catalog.update(new DragDropActivity(), request(invalid)),
                400, "Every sentence needs at least 2 tiles and a meaning.");

        var activity = new DragDropActivity();
        activity.setId(9L);
        var sentence = new DragDropItem();
        sentence.setId(3L);
        sentence.setDragText("喝 \u3164 茶");
        sentence.setDistractors("\u200B 吃");
        when(dragItems.findInDisplayOrder(9L)).thenReturn(List.of(sentence));
        var question = catalog.content(activity).items().getFirst().gradable();
        assertThat(question.tiles()).containsExactlyInAnyOrder("喝", "茶", "吃");
        assertThat(question.answer()).isEqualTo("喝 茶");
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

    /** A set with these items, as an admin saves it. */
    private static PracticeSetRequest request(PracticeItemDto... items) {
        return new PracticeSetRequest("Set", LearningStage.GUIDED, 1, List.of(items), null, List.of());
    }

    /** A tracing set with its strokes, all together and, when given, per character. */
    private static PracticeSetRequest tracing(String characters, int strokes, Integer... characterStrokes) {
        return new PracticeSetRequest("Set", LearningStage.GUIDED, 1,
                List.of(PracticeItemDto.word(characters, null, null)), strokes, List.of(characterStrokes));
    }

    private static Item item(String key, String hanzi, String pinyin, String meaning) {
        return new Item(key, PracticeItemDto.word(hanzi, pinyin, meaning), null);
    }

    private static FlashcardItem card(long id, String hanzi, String pinyin, String meaning) {
        FlashcardItem item = new FlashcardItem();
        item.setId(id);
        item.setHanzi(hanzi);
        item.setPinyin(pinyin);
        item.setMeaning(meaning);
        return item;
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
