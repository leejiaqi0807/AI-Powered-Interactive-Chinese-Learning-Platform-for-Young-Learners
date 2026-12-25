package com.example.aichinese.service.learn;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Random;
import java.util.function.Function;
import java.util.regex.MatchResult;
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
    private static final Pattern PUNCTUATION = Pattern.compile("\\p{P}");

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
            List.of("我住在宿舍", "我在宿舍住", "我住宿舍"),
            List.of("食堂在哪儿", "哪儿是食堂"),
            List.of("银行在哪儿", "哪儿是银行"),
            List.of("明天是十二号", "明天十二号"),
            List.of("五块钱", "五块"),
            List.of("他在看书呢", "他在看书", "他看书呢"),
            List.of("因为下雨所以我不去", "我因为下雨所以不去", "因为下雨我不去", "我因为下雨不去"),
            List.of("请把护照放在桌上", "请把护照放桌上", "护照请放在桌上", "护照请放桌上"),
            List.of("空调已经修好了", "空调修好了"),
            List.of("如果你不方便我们就改天见", "你如果不方便我们就改天见",
                    "如果你不方便我们改天见", "你如果不方便我们改天见"),
            List.of("请在周五之前提交报告", "请周五之前提交报告", "在周五之前请提交报告", "周五之前请提交报告",
                    "报告请在周五之前提交", "报告请周五之前提交"),
            List.of("由于天气原因会议推迟了", "会议由于天气原因推迟了"),
            List.of("只有互相合作才能按时完成项目", "只有互相合作项目才能按时完成"));
    private static final Map<String, List<String>> TRANSLATIONS_BY_SENTENCE = EQUAL_TRANSLATIONS.stream()
            .flatMap(equal -> equal.stream().map(sentence -> Map.entry(sentence, equal)))
            .collect(Collectors.toUnmodifiableMap(Map.Entry::getKey, Map.Entry::getValue));

    // Any other sentence may name its time before or after its subject too: 九点我起床 says the same as 我九点起床. The rule
    // knows pronouns and clear time words only, and leaves alone what belongs to one of them (我的朋友, 九点以前).
    private static final String PRONOUN = "(?>[我你他她它咱]们|大家|[我你您他她它])";
    private static final String NUMBER = "[\\d零〇一二两三四五六七八九十]++";
    private static final String YEAR = "[今明去前后]年";
    /** 下周, 这个月, 八月; a day in it is a time of its own. */
    private static final String PERIOD = "(?:[上下这]个?(?:星期|周)(?![一二三四五六日天末])|[上下这]个月"
            + "|" + NUMBER + "月(?!" + PRONOUN + "?" + NUMBER + "[号日]))";
    /** 明天, 今晚, 下周六, 每个周末, 三月八号, but not the start of 周一三五, 周一到五, 每周三次 or 八号楼. */
    private static final String DAY = "(?:[今明昨前后每]天|[今明昨]晚|[今明]早|(?:每个?|[上下这]个?)?(?:星期|周)(?:末"
            + "|[一二三四五六日天](?![次天]|[到至]?[二三四五六日](?![点个十])))"
            + "|(?:" + NUMBER + "月)?" + NUMBER + "[号日](?![楼线门院房]))";
    private static final String PART_OF_DAY = "(?:[早晚]上|[上中下]午)";
    /** 九点, 9点30分, 三点一刻, but not the start of 九点多 or 三点十五, nor the 一点 of 我一点也不累 ("at all"). */
    private static final String CLOCK_TIME = "(?!一点(?!钟|半|[一三]刻|" + NUMBER + "分)(?:儿|一点|.*[都也不没]))"
            + NUMBER + "点(?:钟|半|[一三]刻|" + NUMBER + "分)?+"
            + "(?![\\d零〇]|[二三四五]?十|[多整差时]|正(?!在)|左右|不到|过" + NUMBER + ")";
    private static final String TIME_WORD = "(?:" + onOneSide(YEAR) + "|" + onOneSide(PERIOD) + "|" + onOneSide(DAY)
            + "|" + onOneSide(PART_OF_DAY) + "|现在|刚才|平时|最近|" + CLOCK_TIME + ")";
    /** One or more in a row (今天晚上, 每天七点半), each complete: not the start of 今天的课, 周五前 or 今天和明天. */
    private static final String TIME = "(?:" + TIME_WORD + "(?!的|[以之]?[前后](?!天)|(?:[和跟与到至]|或者?|还是)" + TIME_WORD
            + "))++";
    /** The wish 大家周末愉快 and the greeting 大家早上好 are no sentences about a time. */
    private static final Pattern PRONOUN_WITH_TIME = Pattern.compile("^(" + TIME + ")?+(" + PRONOUN + ")(" + TIME + ")?+"
            + "((?!(?:好|愉快|快乐)$).+)$");
    /**
     * A sentence whose pronoun only begins the subject: 今天我妈妈很忙, 今天我们三个人去, 今天我和他都去. The time cannot follow that
     * pronoun. In 我们明天学校见 the pronoun is the whole subject, whatever comes after the time.
     */
    private static final Pattern LONGER_SUBJECT = Pattern.compile("^" + TIME + PRONOUN + "(?:的|最好的|家(?!里)|老家|大家|[这那][里儿]"
            + "|[爸妈父母爷奶哥姐弟妹叔伯姑舅姨妻孩班国俩仨]|[表堂][哥姐弟妹]|外[公婆]|阿姨|丈夫|太太|先生|爱人|亲戚|老[公婆师板]"
            + "|儿子|女[儿朋]|男朋|朋友|同[学事屋]|室友|邻居|学[生校]|校长|经理|大学|公司"
            + "|(?!一个人)(?:几|" + NUMBER + ")[个位]|[和跟与].*(?:都|很(?!多)))");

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
        String response = normalize(given);
        if (response.isEmpty()) {
            return false;
        }
        String key = normalize(expected);
        if (response.equals(key)) {
            return true;
        }
        if (type != LearnQuestionType.TRANSLATE_BUILD) {
            return false;
        }
        return translationsOf(key).contains(response)
                || (!LONGER_SUBJECT.matcher(key).find() && pronounFirst(response).equals(pronounFirst(key)));
    }

    /** Pronoun, time and the rest apart, in this order wherever the pronoun stands; any other sentence as it is. */
    private static String pronounFirst(String sentence) {
        return PRONOUN_WITH_TIME.matcher(sentence).replaceFirst("$2 $1$3 $4");
    }

    /** Times of one kind are listed on one side of the subject: 周六周日我们都休息, never 周六我们周日都休息. */
    private static String onOneSide(String times) {
        return times + "(?!" + PRONOUN + times + ")";
    }

    /** A tile may span words that are adjacent only in another accepted translation. */
    static List<String> sentenceKeys(LearnQuestionType type, String expected) {
        String key = normalize(expected);
        if (type != LearnQuestionType.TRANSLATE_BUILD) {
            return List.of(key);
        }
        List<String> listed = translationsOf(key);
        var order = PRONOUN_WITH_TIME.matcher(key);
        if (!order.matches() || LONGER_SUBJECT.matcher(key).find()) {
            return listed;
        }
        // The pronoun can also split a time phrase (今天我九点起床). Let the grader decide which splits work.
        String time = Objects.toString(order.group(1), "") + Objects.toString(order.group(3), "");
        List<String> accepted = new ArrayList<>(listed);
        for (int split = 0; split <= time.length(); split++) {
            String candidate = time.substring(0, split) + order.group(2) + time.substring(split) + order.group(4);
            if (!listed.contains(candidate) && isCorrect(type, key, candidate)) {
                accepted.add(candidate);
            }
        }
        return accepted;
    }

    private static List<String> translationsOf(String normalized) {
        return TRANSLATIONS_BY_SENTENCE.getOrDefault(normalized, List.of(normalized));
    }

    public static String normalize(String value) {
        String text = TextUtils.normalizeAnswerText(value);
        return PUNCTUATION.matcher(text).replaceAll(mark -> isNumericMark(text, mark) ? mark.group() : "");
    }

    /** Keep 3.5, 8:30, 1/2 and -5 distinct. A hyphen after a letter (room-5) is a separator. */
    private static boolean isNumericMark(String text, MatchResult mark) {
        if (mark.end() == text.length() || !Character.isDigit(text.codePointAt(mark.end()))) {
            return false;
        }
        int start = mark.start();
        return switch (text.codePointAt(start)) {
            case '.', ':', '/' -> start > 0 && Character.isDigit(text.codePointBefore(start));
            case '-' -> start == 0 || !Character.isLetter(text.codePointBefore(start));
            default -> false;
        };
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
        StringBuilder sentence = new StringBuilder();
        for (String tile : tiles(spaceSeparated)) {
            if (!sentence.isEmpty()
                    && (isLatin(sentence.codePointBefore(sentence.length())) || isLatin(tile.codePointAt(0)))) {
                sentence.append(' ');
            }
            sentence.append(tile);
        }
        return sentence.toString();
    }

    private static boolean isLatin(int codePoint) {
        return Character.UnicodeScript.of(codePoint) == Character.UnicodeScript.LATIN;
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
