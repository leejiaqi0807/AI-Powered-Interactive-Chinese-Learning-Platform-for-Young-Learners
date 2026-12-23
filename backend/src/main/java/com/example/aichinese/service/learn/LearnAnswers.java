package com.example.aichinese.service.learn;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.entity.enums.LearnQuestionType;
import com.example.aichinese.util.TextUtils;

/**
 * Answer keys and choice lists of Learn questions, mistakes and Practice items: the JSON stored in {@code choices} /
 * {@code options} columns, and the comparison of a given answer with the key.
 */
public final class LearnAnswers {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    /** Punctuation, but not the marks inside a number: "3.5" is not "35", "8:30" not "830" and "-5" not "5". */
    private static final Pattern PUNCTUATION = Pattern.compile(
            "(?!(?<=\\p{Nd})[.:/]\\p{Nd}|(?<!\\p{L})-\\p{Nd})\\p{P}");
    /** A space with no Latin letter on either side. */
    private static final Pattern SPACE_OUTSIDE_LATIN = Pattern.compile("(?<=\\P{IsLatin}) (?=\\P{IsLatin})");

    /**
     * The translations that say the same with the tiles of one exercise: the time phrase before or after the subject,
     * another place for 了, or a word Chinese may leave out without losing any of the English (是 before a date, 在, 就,
     * a final 呢, 钱 after 块). A sentence that drops a meaning or stresses another word is not listed.
     */
    private static final List<List<String>> EQUAL_TRANSLATIONS = List.of(
            List.of("我昨天很忙", "昨天我很忙"),
            List.of("今天下午我去学校", "我今天下午去学校"),
            List.of("我昨天去了学校", "昨天我去了学校", "我昨天去学校了", "昨天我去学校了"),
            List.of("下课以后我回家", "我下课以后回家"),
            List.of("上课以前我喝咖啡", "我上课以前喝咖啡"),
            List.of("我刚才吃了饭", "刚才我吃了饭", "我刚才吃饭了", "刚才我吃饭了"),
            List.of("我今天不能去", "今天我不能去"),
            List.of("我九点才到车站", "九点我才到车站"),
            List.of("我八点上课", "八点我上课"),
            List.of("我们七点见", "七点我们见", "七点见"),
            List.of("你明天有空吗", "明天你有空吗"),
            List.of("我们一起看电影吧", "一起看电影吧"),
            List.of("我住在宿舍", "我在宿舍住"),
            List.of("食堂在哪儿", "哪儿是食堂"),
            List.of("银行在哪儿", "哪儿是银行"),
            List.of("明天是十二号", "明天十二号"),
            List.of("五块钱", "五块"),
            List.of("他在看书呢", "他在看书"),
            List.of("因为下雨所以我不去", "我因为下雨所以不去", "因为下雨我不去", "我因为下雨不去"),
            List.of("请把护照放在桌上", "请把护照放桌上", "护照请放在桌上"),
            List.of("空调已经修好了", "空调修好了"),
            List.of("如果你不方便我们就改天见", "你如果不方便我们就改天见",
                    "如果你不方便我们改天见", "你如果不方便我们改天见"),
            List.of("请在周五之前提交报告", "请周五之前提交报告", "周五之前请提交报告", "报告请在周五之前提交"),
            List.of("由于天气原因会议推迟了", "会议由于天气原因推迟了"),
            List.of("只有互相合作才能按时完成项目", "只有互相合作项目才能按时完成"));
    private static final Map<String, List<String>> TRANSLATIONS_BY_SENTENCE = EQUAL_TRANSLATIONS.stream()
            .flatMap(equal -> equal.stream().map(sentence -> Map.entry(sentence, equal)))
            .collect(Collectors.toUnmodifiableMap(Map.Entry::getKey, Map.Entry::getValue));

    private LearnAnswers() {
    }

    /**
     * True when {@code given} says the same as {@code expected}, ignoring case, width, spaces and punctuation (a built
     * sentence "我 叫 小美" matches "我叫小美。"). Blank answers never match.
     */
    public static boolean matches(String expected, String given) {
        return isCorrect(null, expected, given);
    }

    public static boolean isCorrect(LearnQuestionType type, String expected, String given) {
        String key = normalize(expected);
        String response = normalize(given);
        if (response.isEmpty()) {
            return false;
        }
        return response.equals(key) || translations(type, expected).contains(response);
    }

    /** The other wordings accepted for a translated sentence, normalized; none for any other question. */
    static List<String> translations(LearnQuestionType type, String expected) {
        return type == LearnQuestionType.TRANSLATE_BUILD
                ? TRANSLATIONS_BY_SENTENCE.getOrDefault(normalize(expected), List.of()) : List.of();
    }

    public static String normalize(String value) {
        return PUNCTUATION.matcher(TextUtils.normalizeAnswerText(value)).replaceAll("");
    }

    /**
     * The first answer to each question of a finished run, in answer order. A null first answer is a recorded skip, not
     * an absent question, so a later answer does not replace it.
     */
    static <T, K, V> Map<K, V> firstAnswers(List<T> answers, Function<T, K> question, Function<T, V> answer) {
        Map<K, V> first = new LinkedHashMap<>();
        for (T given : answers) {
            K key = question.apply(given);
            if (!first.containsKey(key)) {
                first.put(key, answer.apply(given));
            }
        }
        return first;
    }

    /** Sentence tiles in order: the words of a "我 叫 小美" answer. */
    public static List<String> tiles(String spaceSeparated) {
        return TextUtils.splitSpaces(spaceSeparated);
    }

    /**
     * Tiles as written: a space stays only next to a Latin letter. Chinese, digits and CJK punctuation close up
     * ("教室 在 2 楼" reads "教室在2楼", "你 叫 什么 名字 ？" reads "你叫什么名字？"), while English words and pinyin
     * syllables keep their spaces ("Good night", "mā pà dú hē", "我叫 Amira"). The Learn path seed writes its sentences
     * with this rule too.
     */
    public static String joinTiles(String spaceSeparated) {
        return SPACE_OUTSIDE_LATIN.matcher(String.join(" ", tiles(spaceSeparated))).replaceAll("");
    }

    /** Keep the board stable on reload and avoid starting with an accepted translation. */
    public static List<String> mixedTiles(List<String> answer, List<String> extras, long seed) {
        List<String> tiles = new ArrayList<>(answer.size() + extras.size());
        tiles.addAll(answer);
        tiles.addAll(extras);
        Collections.shuffle(tiles, new Random(seed));
        String expected = String.join(" ", answer);
        List<String> prefix = tiles.subList(0, answer.size());
        for (int i = 1; i < tiles.size(); i++) {
            if (tiles.getFirst().equals(tiles.get(i))) {
                continue;
            }
            if (!isCorrect(LearnQuestionType.TRANSLATE_BUILD, expected, String.join(" ", prefix))) {
                break;
            }
            Collections.swap(tiles, 0, i);
        }
        return List.copyOf(tiles);
    }

    // JSON

    public static String writeOptions(List<ChoiceOptionDto> options) {
        return optionsNode(options).toString();
    }

    static ArrayNode optionsNode(List<ChoiceOptionDto> options) {
        ArrayNode array = MAPPER.createArrayNode();
        for (ChoiceOptionDto option : options) {
            ObjectNode node = array.addObject();
            node.put("text", option.text());
            if (option.pinyin() != null && !option.pinyin().isBlank()) {
                node.put("pinyin", option.pinyin());
            }
        }
        return array;
    }

    public static String writeTiles(List<String> tiles) {
        ArrayNode array = MAPPER.createArrayNode();
        tiles.forEach(array::add);
        return array.toString();
    }

    public static List<ChoiceOptionDto> readOptions(String json) {
        return optionsOf(read(json));
    }

    static List<ChoiceOptionDto> optionsOf(JsonNode array) {
        List<ChoiceOptionDto> options = new ArrayList<>();
        for (JsonNode node : array) {
            options.add(new ChoiceOptionDto(
                    node.path("text").asText(),
                    node.hasNonNull("pinyin") ? node.get("pinyin").asText() : null));
        }
        return List.copyOf(options);
    }

    public static List<String> readTiles(String json) {
        List<String> tiles = new ArrayList<>();
        for (JsonNode node : read(json)) {
            tiles.add(node.asText());
        }
        return List.copyOf(tiles);
    }

    /** The index of the option that matches {@code answer}, or -1 when none does. */
    static int indexOf(List<ChoiceOptionDto> options, String answer) {
        String key = normalize(answer);
        if (key.isEmpty()) {
            return -1;
        }
        for (int index = 0; index < options.size(); index++) {
            if (key.equals(normalize(options.get(index).text()))) {
                return index;
            }
        }
        return -1;
    }

    /** The pinyin of the option that matches {@code answer} ({@link #indexOf}), if the options carry it. */
    static String pinyinOf(List<ChoiceOptionDto> options, String answer) {
        int index = indexOf(options, answer);
        return index < 0 ? null : options.get(index).pinyin();
    }

    /** A stored JSON payload, as {@link PracticeCatalog} wrote it. */
    static JsonNode read(String json) {
        try {
            return MAPPER.readTree(json);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Stored practice payload is not JSON", exception);
        }
    }
}
