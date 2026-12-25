package com.example.aichinese.service.learn;

import static com.example.aichinese.dto.learn.PracticeSetRequest.MAX_STROKES_PER_CHARACTER;
import static com.example.aichinese.dto.learn.PracticeSetRequest.MAX_TOTAL_STROKES;
import static com.example.aichinese.dto.learn.PracticeSetRequest.MAX_TRACING_CHARACTERS;
import static com.example.aichinese.util.TextUtils.collapseWhitespaceToNull;
import static com.example.aichinese.util.TextUtils.normalizeAnswerText;
import static com.example.aichinese.util.TextUtils.tracingCharacterCount;
import static com.example.aichinese.util.TextUtils.trimToNull;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.SplittableRandom;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.stream.Stream;

import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.dto.learn.PracticeItemDto;
import com.example.aichinese.dto.learn.PracticeSetRequest;
import com.example.aichinese.entity.DragDropActivity;
import com.example.aichinese.entity.DragDropItem;
import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.FlashcardItem;
import com.example.aichinese.entity.ListeningExercise;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.MatchingGameItem;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.TypingExercise;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.LearnQuestionType;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.DragDropItemRepository;
import com.example.aichinese.repository.FlashcardItemRepository;
import com.example.aichinese.repository.MatchingGameItemRepository;
import com.example.aichinese.service.RewardRules;

import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;

/**
 * The Practice library's six set types on top of their activity tables. A practice set is platform content: an
 * activity created by an admin (or seeded, with no author). The activities of class lessons belong to their lessons
 * and are never practice sets. For each type this class reads a set's items with their answer keys, and writes an
 * admin's request back to the entity and its child rows. Saving and publishing both check for playable material.
 */
@Component
@RequiredArgsConstructor
public class PracticeCatalog {

    /** Max distractor meanings included alongside the right meaning in Revision choice questions. */
    private static final int CHOICE_DECOYS = 3;

    private final EntityManager entityManager;
    private final FlashcardItemRepository flashcardItems;
    private final DragDropItemRepository dragDropItems;
    private final MatchingGameItemRepository matchingItems;

    /**
     * A set's content with its answer keys. A tracing set has its strokes, all together and, when known, per character
     * ({@code characterStrokes}, else null).
     */
    public record SetContent(List<Item> items, Integer strokeCount, List<Integer> characterStrokes) {
        PracticeSetRequest editableRequest(PracticeActivityContent set) {
            return new PracticeSetRequest(set.getTitle(), set.getLearningStage(), set.getHskLevel(),
                    items.stream().map(Item::data).toList(), strokeCount, characterStrokes);
        }
    }

    /** Build shuffled options and answer keys only when the caller actually grades or hints this item. */
    public record Item(String key, PracticeItemDto data, Supplier<GradableItem> question) {
        public GradableItem gradable() {
            return question == null ? null : question.get(); // Flashcards and tracing are self-assessed.
        }
    }

    // Reads

    public SetContent content(PracticeActivityContent set) {
        if (set instanceof TracingExercise tracing) {
            var word = PracticeItemDto.word(tracing.getTargetCharacter(), tracing.getPinyin(), tracing.getMeaning());
            return new SetContent(List.of(new Item("0", word, null)), tracing.getStrokeCount(), characterStrokes(tracing));
        }
        List<Item> items = switch (set) {
            case Flashcard cards -> readFlashcards(cards);
            case ListeningExercise exercise -> readListening(exercise);
            case DragDropActivity activity -> readDragDrop(activity);
            case MatchingGame game -> readMatching(game);
            case TypingExercise exercise -> readTyping(exercise);
            default -> throw new IllegalArgumentException("Unknown practice set " + set.getClass());
        };
        return new SetContent(items, null, null);
    }

    /**
     * How Revision presents a flashcard once the learner marked it "Still learning": what the word means,
     * among up to 3 other meanings of its set (in a stable mixed order), with its Chinese read aloud.
     */
    public static GradableItem flashcardQuestion(SetContent content, Item card) {
        return meaningQuestion(card.data(), flashcardDistractors(card.data(), content.items().stream().map(Item::data).toList()),
                card.key().hashCode(), card.data().hanzi());
    }

    // Revision shows only the word and its pinyin. An example on the back cannot disambiguate two senses
    // of the same prompt. Also exclude those senses when they reappear on a different card as a synonym.
    private static Stream<String> flashcardDistractors(PracticeItemDto prompt, List<PracticeItemDto> cards) {
        String word = LearnAnswers.normalize(prompt.hanzi());
        String pinyin = LearnAnswers.normalize(prompt.pinyin());
        Set<String> accepted = new HashSet<>();
        for (PracticeItemDto other : cards) {
            if (word.equals(LearnAnswers.normalize(other.hanzi()))
                    && pinyin.equals(LearnAnswers.normalize(other.pinyin()))) {
                accepted.add(LearnAnswers.normalize(other.meaning()));
            }
        }
        return cards.stream().map(PracticeItemDto::meaning)
                .filter(meaning -> !accepted.contains(LearnAnswers.normalize(meaning)));
    }

    /** Flashcards and matching use the first three distinct distractors, shuffled with the right answer. */
    private static GradableItem meaningQuestion(PracticeItemDto word, Stream<String> pool, long seed, String audio) {
        String answer = word.meaning();
        Set<String> seen = new HashSet<>();
        seen.add(LearnAnswers.normalize(answer));
        seen.add("");
        List<String> meanings = new ArrayList<>(CHOICE_DECOYS + 1);
        pool.filter(text -> seen.add(LearnAnswers.normalize(text))).limit(CHOICE_DECOYS).forEachOrdered(meanings::add);
        meanings.add(answer);
        return new GradableItem(AnswerKind.CHOICE, LearnQuestionType.MEANING, null, word.hanzi(),
                word.pinyin(), answer, audio, shuffledChoices(meanings, seed), List.of(), answer, null);
    }

    // Writes

    public PracticeActivityContent create(PracticeType type, PracticeSetRequest request, User author) {
        PracticeActivityContent set = switch (type) {
            case FLASHCARDS -> new Flashcard();
            case LISTENING -> new ListeningExercise();
            case TRACING -> new TracingExercise();
            case DRAG_DROP -> new DragDropActivity();
            case MATCHING -> new MatchingGame();
            case TYPING -> new TypingExercise();
        };
        set.setCreatedByUser(author);
        set.setContentStatus(ContentStatus.DRAFT);
        update(set, editableFields(type, request));
        return set;
    }

    /** Use the same fields for retry comparison, item identity and storage, even with a shared editor payload. */
    static PracticeSetRequest editableFields(PracticeType type, PracticeSetRequest request) {
        var items = request.items().stream().map(item -> switch (type) {
            case FLASHCARDS -> PracticeItemDto.flashcard(item.hanzi(), item.pinyin(), item.meaning(),
                    item.example(), item.exampleMeaning());
            case LISTENING -> PracticeItemDto.listening(item.prompt(), item.audioText(), item.options(),
                    item.correctIndex(), item.explanation());
            case MATCHING, TRACING -> PracticeItemDto.word(item.hanzi(), item.pinyin(), item.meaning());
            case DRAG_DROP -> PracticeItemDto.withDistractors(
                    collapseWhitespaceToNull(item.hanzi()), item.pinyin(), item.meaning(),
                    collapseWhitespaceToNull(item.distractors()));
            case TYPING -> PracticeItemDto.withDistractors(item.hanzi(), item.pinyin(), item.meaning(),
                    String.join(" ", distinctTiles(item.distractors())));
        }).toList();
        Integer total = type == PracticeType.TRACING ? request.strokeCount() : null;
        List<Integer> strokes = type == PracticeType.TRACING ? request.characterStrokes() : List.of();
        if (total != null && strokes.isEmpty() && items.size() == 1 && tracingCharacterCount(items.getFirst().hanzi()) == 1) {
            strokes = List.of(total);
        }
        return new PracticeSetRequest(request.title(), request.stage(), request.hskLevel(), items, total, strokes);
    }

    /** A stored draft may predate today's rules. Validate without rewriting any of its rows or item keys. */
    static void validate(PracticeActivityContent set, PracticeSetRequest request) {
        if (normalizeAnswerText(request.title()).isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "Title is required.");
        }
        if (request.items().isEmpty() && !(set instanceof TracingExercise) && !(set instanceof MatchingGame)) {
            throw new ResponseStatusException(BAD_REQUEST, "Add at least one item to this set.");
        }
        switch (set) {
            case Flashcard ignored -> validateFlashcards(request);
            case ListeningExercise ignored -> validateListening(request);
            case TracingExercise ignored -> validateTracing(request);
            case DragDropActivity ignored -> validateDragDrop(request);
            case MatchingGame ignored -> validateMatching(request);
            case TypingExercise ignored -> validateTyping(request);
            default -> throw new IllegalArgumentException("Unknown practice set " + set.getClass());
        }
    }

    /** Validate and persist the result of {@link #editableFields}. */
    void update(PracticeActivityContent set, PracticeSetRequest request) {
        validate(set, request);
        switch (set) {
            case Flashcard cards -> writeFlashcards(cards, request);
            case ListeningExercise exercise -> writeListening(exercise, request);
            case TracingExercise exercise -> writeTracing(exercise, request);
            case DragDropActivity activity -> writeDragDrop(activity, request);
            case MatchingGame game -> writeMatching(game, request);
            case TypingExercise exercise -> writeTyping(exercise, request);
            default -> throw new IllegalArgumentException("Unknown practice set " + set.getClass());
        }
    }

    /** Save after validation and any payload fields, before inserting child rows that need the parent's id. */
    private void save(PracticeType type, PracticeActivityContent set, PracticeSetRequest request) {
        set.setTitle(request.title());
        set.setLearningStage(request.stage());
        set.setHskLevel(request.hskLevel());
        set.setXpReward(RewardRules.practiceSetXp(type, request.hskLevel(), request.items().size()));
        if (set.getId() == null) {
            entityManager.persist(set);
        } else {
            set.touch();
        }
    }

    private static String textOf(JsonNode node, String field) {
        return node.hasNonNull(field) ? trimToNull(node.get(field).asText()) : null;
    }

    /**
     * Validates a set's choice questions: each needs 2+ answers with text and one of them ticked, and no two answers
     * that read the same. Answers are graded by their text as {@link LearnAnswers#matches} reads it, so a second
     * "Hello" (or "hello!") would be graded right as well, and the hint and the editor would take the first one for the
     * ticked answer.
     */
    private static void validateChoices(List<PracticeItemDto> questions) {
        boolean duplicates = false;
        for (PracticeItemDto item : questions) {
            Set<String> answers = new HashSet<>();
            for (ChoiceOptionDto option : item.options()) {
                answers.add(LearnAnswers.normalize(option.text()));
            }
            int count = item.options().size();
            Integer correct = item.correctIndex();
            if (count < 2 || answers.contains("") || correct == null || correct < 0 || correct >= count) {
                throw new ResponseStatusException(BAD_REQUEST,
                        "Every question needs at least 2 answers with the right one ticked.");
            }
            duplicates |= answers.size() != count;
        }
        if (duplicates) {
            throw new ResponseStatusException(BAD_REQUEST, "The answers of a question must all be different.");
        }
    }

    /** Space-separated words without empty or repeated entries (as {@link LearnAnswers#matches} compares them). */
    private static List<String> distinctTiles(String spaceSeparated) {
        Set<String> seen = new HashSet<>();
        return LearnAnswers.tiles(spaceSeparated).stream()
                .filter(tile -> {
                    String normalized = LearnAnswers.normalize(tile);
                    return !normalized.isEmpty() && seen.add(normalized);
                })
                .toList();
    }

    private static void validateFlashcards(PracticeSetRequest request) {
        Set<String> meanings = new HashSet<>();
        for (PracticeItemDto card : request.items()) {
            String meaning = LearnAnswers.normalize(card.meaning());
            if (LearnAnswers.normalize(card.hanzi()).isEmpty() || meaning.isEmpty()) {
                throw new ResponseStatusException(BAD_REQUEST, "Every card needs Chinese and a meaning.");
            }
            meanings.add(meaning);
        }
        if (meanings.size() < 2) {
            throw new ResponseStatusException(BAD_REQUEST, "Add at least 2 cards with different meanings.");
        }
        if (request.items().stream().anyMatch(card -> flashcardDistractors(card, request.items()).findAny().isEmpty())) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "Add a different word and meaning so each card has a wrong option for Revision.");
        }
    }

    private List<Item> readFlashcards(Flashcard entity) {
        return flashcardItems.findByFlashcardIdOrderBySortOrderAscIdAsc(entity.getId()).stream()
                .map(card -> new Item(String.valueOf(card.getId()), cardData(card), null))
                .toList();
    }

    private static PracticeItemDto cardData(FlashcardItem card) {
        return PracticeItemDto.flashcard(card.getHanzi(), card.getPinyin(), card.getMeaning(),
                card.getExample(), card.getExampleMeaning());
    }

    private void writeFlashcards(Flashcard saved, PracticeSetRequest request) {
        List<FlashcardItem> existing = saved.getId() == null ? List.of()
                : flashcardItems.findByFlashcardIdOrderBySortOrderAscIdAsc(saved.getId());
        save(PracticeType.FLASHCARDS, saved, request);
        ChildRows.writePractice(existing, request.items(), PracticeCatalog::cardData, FlashcardItem::new, flashcardItems,
                (card, position, data) -> {
                    card.setFlashcard(saved);
                    card.setSortOrder(position);
                    card.setHanzi(data.hanzi());
                    card.setPinyin(data.pinyin());
                    card.setMeaning(data.meaning());
                    card.setExample(data.example());
                    card.setExampleMeaning(data.exampleMeaning());
                });
    }

    /**
     * Listening questions live in the exercise's JSON payload:
     * {@code {"questions":[{"question":"...","audioText":"一杯茶","options":[{"text":"一杯茶","pinyin":"yì bēi chá"}],
     * "answer":"一杯茶","explanation":"..."}]}}. The Chinese is read aloud by speech synthesis.
     */
    private static void validateListening(PracticeSetRequest request) {
        if (request.items().stream().anyMatch(question -> normalizeAnswerText(question.audioText()).isEmpty())) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "Every listening question needs the Chinese that is read aloud.");
        }
        validateChoices(request.items());
    }

    private static List<Item> readListening(ListeningExercise entity) {
        List<Item> items = new ArrayList<>();
        for (JsonNode node : LearnAnswers.read(entity.getQuestionPayload()).path("questions")) {
            List<ChoiceOptionDto> options = LearnAnswers.optionsOf(node.path("options"));
            String answer = textOf(node, "answer");
            String prompt = textOf(node, "question");
            String audio = textOf(node, "audioText");
            String explanation = textOf(node, "explanation");
            PracticeItemDto data = PracticeItemDto.listening(
                    prompt, audio, options, LearnAnswers.indexOf(options, answer), explanation);
            items.add(new Item(node.path("key").asText(String.valueOf(items.size())), data,
                    () -> new GradableItem(AnswerKind.CHOICE, null, prompt, null, null, null, audio,
                            options, List.of(), answer, explanation)));
        }
        return List.copyOf(items);
    }

    // Historical JSON payloads used their array index as the key. Preserve those keys on the first edit,
    // and never recycle a removed position for a different question.
    private static List<String> itemKeys(List<Item> existing, List<PracticeItemDto> items) {
        if (existing == null) {
            return java.util.stream.IntStream.range(0, items.size()).mapToObj(String::valueOf).toList();
        }
        return ChildRows.alignPractice(new ArrayList<>(existing), items, Item::data).stream()
                .map(match -> match == null ? UUID.randomUUID().toString() : match.key()).toList();
    }

    private void writeListening(ListeningExercise entity, PracticeSetRequest request) {
        List<String> keys = itemKeys(entity.getId() == null ? null : readListening(entity), request.items());
        ObjectNode root = JsonNodeFactory.instance.objectNode();
        ArrayNode questions = root.putArray("questions");
        for (int index = 0; index < request.items().size(); index++) {
            PracticeItemDto data = request.items().get(index);
            List<ChoiceOptionDto> options = data.options();
            ObjectNode question = questions.addObject();
            question.put("key", keys.get(index));
            question.put("question", data.prompt());
            question.put("audioText", data.audioText());
            question.set("options", LearnAnswers.optionsNode(options));
            question.put("answer", options.get(data.correctIndex()).text());
            if (data.explanation() != null) {
                question.put("explanation", data.explanation());
            }
        }
        entity.setQuestionPayload(root.toString());
        save(PracticeType.LISTENING, entity, request);
    }

    private static void validateTracing(PracticeSetRequest request) {
        int characters = request.items().isEmpty() ? 0 : tracingCharacterCount(request.items().getFirst().hanzi());
        if (characters == 0) {
            throw new ResponseStatusException(BAD_REQUEST, "Add the characters to write.");
        }
        if (request.items().size() != 1) {
            throw new ResponseStatusException(BAD_REQUEST, "Put the characters of a tracing set in one row.");
        }
        if (characters > MAX_TRACING_CHARACTERS) {
            throw new ResponseStatusException(BAD_REQUEST, "A tracing set has at most 10 characters.");
        }
        if (request.strokeCount() == null || request.strokeCount() <= 0) {
            throw new ResponseStatusException(BAD_REQUEST, "Enter how many strokes the characters have.");
        }
        if (request.strokeCount() > MAX_TOTAL_STROKES) {
            throw new ResponseStatusException(BAD_REQUEST, "Total strokes must be between 1 and 600.");
        }
        if (characters == 1 && request.strokeCount() > MAX_STROKES_PER_CHARACTER) {
            throw new ResponseStatusException(BAD_REQUEST, "Strokes must be between 1 and 60.");
        }
        if (characters > 1
                && (request.strokeCount() < characters || request.strokeCount() > characters * MAX_STROKES_PER_CHARACTER)) {
            throw new ResponseStatusException(BAD_REQUEST, "Each character needs 1 to 60 strokes.");
        }
        List<Integer> perCharacter = request.characterStrokes();
        if (!perCharacter.isEmpty()) {
            if (perCharacter.stream().anyMatch(strokes -> strokes != null && strokes > MAX_STROKES_PER_CHARACTER)) {
                throw new ResponseStatusException(BAD_REQUEST, "Strokes must be between 1 and 60.");
            }
            if (perCharacter.size() != characters
                    || perCharacter.stream().anyMatch(strokes -> strokes == null || strokes <= 0)
                    || perCharacter.stream().mapToInt(Integer::intValue).sum() != request.strokeCount()) {
                throw new ResponseStatusException(BAD_REQUEST,
                        "Give the strokes of each character, adding up to the total.");
            }
        }
    }

    /**
     * As saved ({@link #writeTracing}: comma-separated, checked against the total on save), or a single character's
     * {@code strokeCount}; null for a word whose set does not give them.
     */
    private static List<Integer> characterStrokes(TracingExercise entity) {
        if (entity.getCharacterStrokes() != null) {
            return Stream.of(entity.getCharacterStrokes().split(",")).map(Integer::valueOf).toList();
        }
        return tracingCharacterCount(entity.getTargetCharacter()) == 1 ? List.of(entity.getStrokeCount()) : null;
    }

    private void writeTracing(TracingExercise entity, PracticeSetRequest request) {
        PracticeItemDto data = request.items().getFirst();
        entity.setTargetCharacter(data.hanzi());
        entity.setPinyin(data.pinyin());
        entity.setMeaning(data.meaning());
        entity.setStrokeCount(request.strokeCount());
        entity.setCharacterStrokes(request.characterStrokes().isEmpty()
                ? null
                : String.join(",", request.characterStrokes().stream().map(String::valueOf).toList()));
        save(PracticeType.TRACING, entity, request);
    }

    private static void validateDragDrop(PracticeSetRequest request) {
        boolean complete = request.items().stream()
                .allMatch(sentence -> hasChineseAndMeaning(sentence) && LearnAnswers.tiles(sentence.hanzi()).size() >= 2);
        if (!complete) {
            throw new ResponseStatusException(BAD_REQUEST, "Every sentence needs at least 2 tiles and a meaning.");
        }
    }

    private static boolean hasChineseAndMeaning(PracticeItemDto item) {
        return !LearnAnswers.normalize(item.hanzi()).isEmpty() && !LearnAnswers.normalize(item.meaning()).isEmpty();
    }

    private List<Item> readDragDrop(DragDropActivity entity) {
        return dragDropItems.findInDisplayOrder(entity.getId()).stream()
                .map(sentence -> new Item(String.valueOf(sentence.getId()), sentenceData(sentence), () -> sentenceQuestion(sentence)))
                .toList();
    }

    private static PracticeItemDto sentenceData(DragDropItem sentence) {
        return PracticeItemDto.withDistractors(sentence.getDragText(), sentence.getPinyin(),
                sentence.getTargetZone(), sentence.getDistractors());
    }

    private static GradableItem sentenceQuestion(DragDropItem sentence) {
        List<String> tiles = LearnAnswers.mixedTiles(LearnAnswers.tiles(sentence.getDragText()),
                LearnAnswers.tiles(sentence.getDistractors()), sentence.getId());
        return new GradableItem(AnswerKind.BUILD, LearnQuestionType.TRANSLATE_BUILD,
                null, LearnAnswers.joinTiles(sentence.getDragText()), sentence.getPinyin(),
                sentence.getTargetZone(), null, List.of(), tiles, sentence.getDragText(), null);
    }

    private void writeDragDrop(DragDropActivity saved, PracticeSetRequest request) {
        List<DragDropItem> existing = saved.getId() == null ? List.of() : dragDropItems.findInDisplayOrder(saved.getId());
        save(PracticeType.DRAG_DROP, saved, request);
        ChildRows.writePractice(existing, request.items(),
                PracticeCatalog::sentenceData, DragDropItem::new, dragDropItems,
                (sentence, position, data) -> {
                    sentence.setDragDropActivity(saved);
                    sentence.setSortOrder(position);
                    sentence.setDragText(data.hanzi());
                    sentence.setTargetZone(data.meaning());
                    sentence.setPinyin(data.pinyin());
                    sentence.setDistractors(data.distractors());
                });
    }

    private static void validateMatching(PracticeSetRequest request) {
        List<PracticeItemDto> pairs = request.items();
        if (pairs.size() < 2) {
            throw new ResponseStatusException(BAD_REQUEST, "Add at least 2 pairs.");
        }
        Set<String> words = new HashSet<>();
        Set<String> meanings = new HashSet<>();
        for (PracticeItemDto pair : pairs) {
            String word = LearnAnswers.normalize(pair.hanzi());
            String meaning = LearnAnswers.normalize(pair.meaning());
            if (word.isEmpty() || meaning.isEmpty()) {
                throw new ResponseStatusException(BAD_REQUEST, "Every pair needs Chinese and a meaning.");
            }
            words.add(word);
            meanings.add(meaning);
        }
        if (words.size() != pairs.size()) {
            throw new ResponseStatusException(BAD_REQUEST, "Each pair needs different Chinese.");
        }
        if (meanings.size() != pairs.size()) {
            throw new ResponseStatusException(BAD_REQUEST, "Each pair needs a different meaning.");
        }
    }

    private List<Item> readMatching(MatchingGame entity) {
        List<MatchingGameItem> pairs = matchingItems.findInDisplayOrder(entity.getId());
        return pairs.stream()
                .map(pair -> {
                    PracticeItemDto data = pairData(pair);
                    return new Item(String.valueOf(pair.getId()), data,
                            () -> meaningQuestion(data, pairs.stream().map(MatchingGameItem::getRightText),
                                    pair.getId(), null));
                })
                .toList();
    }

    private static PracticeItemDto pairData(MatchingGameItem pair) {
        return PracticeItemDto.word(pair.getLeftText(), pair.getPinyin(), pair.getRightText());
    }

    private void writeMatching(MatchingGame saved, PracticeSetRequest request) {
        List<MatchingGameItem> existing = saved.getId() == null ? List.of() : matchingItems.findInDisplayOrder(saved.getId());
        save(PracticeType.MATCHING, saved, request);
        ChildRows.writePractice(existing, request.items(), PracticeCatalog::pairData, MatchingGameItem::new, matchingItems,
                (pair, position, data) -> {
                    pair.setMatchingGame(saved);
                    pair.setSortOrder(position);
                    pair.setLeftText(data.hanzi());
                    pair.setRightText(data.meaning());
                    pair.setPinyin(data.pinyin());
                });
    }

    /**
     * Pinyin typing. A word is the meaning to read, the characters and pinyin of the answer, and decoys: other words
     * spelt with the same letters, which are offered next to the answer once the pinyin is typed. Graded as a choice
     * among those candidates, so a waiting mistake can be reviewed as "Which one is “thank you”?".
     */
    private static void validateTyping(PracticeSetRequest request) {
        if (request.items().stream().anyMatch(word -> word.pinyin() == null || !hasChineseAndMeaning(word))) {
            throw new ResponseStatusException(BAD_REQUEST, "Every word needs Chinese, pinyin and a meaning.");
        }
        if (request.items().stream().anyMatch(word -> Pinyin.typed(word.pinyin()).isEmpty())) {
            throw new ResponseStatusException(BAD_REQUEST, "Write the pinyin in letters, for example xièxie.");
        }
        for (PracticeItemDto word : request.items()) {
            List<String> decoys = distinctTiles(word.distractors());
            if (decoys.size() < 2 || decoys.stream().anyMatch(decoy -> LearnAnswers.matches(decoy, word.hanzi()))) {
                throw new ResponseStatusException(BAD_REQUEST,
                        "Every word needs at least 2 look-alike words that are not the answer.");
            }
        }
    }

    private static List<Item> readTyping(TypingExercise entity) {
        List<Item> items = new ArrayList<>();
        for (JsonNode node : LearnAnswers.read(entity.getWordPayload()).path("words")) {
            PracticeItemDto data = PracticeItemDto.withDistractors(textOf(node, "hanzi"), textOf(node, "pinyin"),
                    textOf(node, "meaning"), textOf(node, "decoys"));
            long seed = entity.getId() * 31 + items.size();
            items.add(new Item(node.path("key").asText(String.valueOf(items.size())), data, () -> typingQuestion(data, seed)));
        }
        return List.copyOf(items);
    }

    private static GradableItem typingQuestion(PracticeItemDto data, long seed) {
        List<String> words = new ArrayList<>();
        words.add(data.hanzi());
        distinctTiles(data.distractors()).stream()
                .filter(decoy -> !LearnAnswers.matches(decoy, data.hanzi())).forEach(words::add);
        // Only the answer has pinyin, so showing it on the choices would give away the answer in Revision.
        return new GradableItem(AnswerKind.CHOICE, LearnQuestionType.HANZI, null, data.hanzi(), data.pinyin(),
                data.meaning(), null, shuffledChoices(words, seed), List.of(), data.hanzi(), null);
    }

    private static List<ChoiceOptionDto> shuffledChoices(List<String> words, long seed) {
        return shuffled(words, seed).stream().map(text -> new ChoiceOptionDto(text, null)).toList();
    }

    private void writeTyping(TypingExercise entity, PracticeSetRequest request) {
        List<String> keys = itemKeys(entity.getId() == null ? null : readTyping(entity), request.items());
        ObjectNode root = JsonNodeFactory.instance.objectNode();
        ArrayNode words = root.putArray("words");
        for (int index = 0; index < request.items().size(); index++) {
            PracticeItemDto data = request.items().get(index);
            ObjectNode word = words.addObject();
            word.put("key", keys.get(index));
            word.put("meaning", data.meaning());
            word.put("hanzi", data.hanzi());
            word.put("pinyin", data.pinyin());
            word.put("decoys", data.distractors());
        }
        entity.setWordPayload(root.toString());
        save(PracticeType.TYPING, entity, request);
    }

    /** Unlike sentence tiles, choices may keep their order. Forcing a swap fixes every two-choice answer in place. */
    static List<String> shuffled(List<String> choices, long seed) {
        List<String> mixed = new ArrayList<>(choices);
        Collections.shuffle(mixed, new SplittableRandom(seed));
        return List.copyOf(mixed);
    }
}
