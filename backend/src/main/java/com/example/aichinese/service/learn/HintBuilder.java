package com.example.aichinese.service.learn;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.dto.learn.HintDto.Step;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearnQuestionType;
import com.example.aichinese.util.TextUtils;

/**
 * Hints written from an item's own answer key, so a hint is never wrong and never gives the whole answer before the
 * last rung of its ladder. Each kind of item has a ladder from a light nudge to a strong one:
 * <ul>
 *   <li>a choice: rule out one wrong answer, then a clue (the explanation with the answer left out, or the first
 *   sound or letter of the answer), then only two answers left;</li>
 *   <li>listening: the first sound to listen for, then rule out one wrong answer, then two left;</li>
 *   <li>a sentence of tiles: the first word, the words that do not belong (or the second word), then all but the
 *   last word in order;</li>
 *   <li>pinyin typing: the first sound and how many syllables, the initials of every syllable, then the pinyin to
 *   type;</li>
 *   <li>matching: the pair of the word the student is stuck on;</li>
 *   <li>tracing: the strokes to write, then the stroke-order rules.</li>
 * </ul>
 * A student gets one hint per item ({@link #single}): the rung their level reaches, with the answers the lighter rungs
 * rule out; a ladder shorter than that gives its last rung.
 */
final class HintBuilder {

    private static final Pattern HAN = Pattern.compile("\\p{IsHan}");
    private static final String NON_HAN_WORD = "[\\p{L}\\p{N}&&\\P{IsHan}]";
    /** Where a clue leaves the answer out: "菜单 (càidān) is the ___." */
    private static final String BLANK = "___";

    private HintBuilder() {
    }

    /** The ladder of a choice or a sentence item; listening choices lead with the sound to listen for. */
    static List<Step> ladder(GradableItem item) {
        if (item.answerKind() == AnswerKind.BUILD) {
            return sentenceLadder(item);
        }
        // A Learn listening question, or a Practice listening question (audio and no characters).
        boolean listening = item.type() == LearnQuestionType.LISTEN_CHOOSE
                || (item.type() == null && item.audioText() != null && item.hanzi() == null);
        return choiceLadder(item, listening);
    }

    /** Pinyin typing: the sound of the answer, never the characters. */
    static List<Step> typingLadder(GradableItem item) {
        List<String> syllables = Pinyin.syllables(item.pinyin());
        if (syllables.isEmpty()) {
            return List.of();
        }
        List<String> initials = syllables.stream().map(HintBuilder::firstSound).toList();
        List<Step> rungs = new ArrayList<>();
        rungs.add(new Step("FIRST_SOUND", List.of(), List.of(), initials.get(0), syllables.size(), List.of()));
        if (syllables.size() > 1) {
            rungs.add(new Step("INITIALS", initials, List.of(), null, syllables.size(), List.of()));
        }
        rungs.add(new Step("TYPE_THIS", List.of(), List.of(), Pinyin.typed(item.pinyin()), syllables.size(), List.of()));
        return rungs;
    }

    /** Matching: the pair of the word the student is stuck on. */
    static List<Step> pairLadder(GradableItem item) {
        return List.of(new Step("PAIR", List.of(item.hanzi(), item.answer()),
                pinyinList(item.pinyin()), null, null, List.of()));
    }

    /** Tracing: the order rules that hold for every character. The player already counts the strokes. */
    static List<Step> tracingLadder() {
        return List.of(new Step("STROKE_ORDER", List.of(), List.of(), null, null, List.of()));
    }

    /**
     * An item's one hint: rung {@code depth} of its ladder (the last one when the ladder is shorter), with every answer
     * the rungs up to it rule out. Null for an empty ladder.
     */
    static Step single(List<Step> ladder, int depth) {
        int reached = Math.min(ladder.size(), depth);
        if (reached < 1) {
            return null;
        }
        Step selected = ladder.get(reached - 1);
        if (reached == 1) {
            return selected;
        }
        // A listening ladder rules an answer out after its clue. The deeper hint keeps both, as for the other choices.
        if (selected.kind().equals("RULE_OUT")) {
            selected = ladder.get(reached - 2);
        }
        List<String> ruledOut = ladder.subList(0, reached).stream()
                .flatMap(rung -> rung.ruledOut().stream())
                .distinct()
                .toList();
        return new Step(selected.kind(), selected.words(), selected.pinyin(), selected.text(), selected.count(), ruledOut);
    }

    // Ladders

    private static List<Step> choiceLadder(GradableItem item, boolean listening) {
        List<ChoiceOptionDto> options = item.options();
        int answerIndex = LearnAnswers.indexOf(options, item.answer());
        if (answerIndex < 0) {
            return List.of();
        }
        ChoiceOptionDto answer = options.get(answerIndex);
        List<String> wrong = options.stream().map(ChoiceOptionDto::text)
                .filter(text -> !item.isCorrect(text)).distinct().toList();
        Step ruleOut = null;
        if (wrong.size() >= 2) {
            // The last wrong answer: the same one every time, so a second look gives the same first step.
            String out = wrong.getLast();
            ruleOut = new Step("RULE_OUT", List.of(out), pinyinList(LearnAnswers.pinyinOf(options, out)), null, null,
                    List.of(out));
        }
        Step clue = clue(item, answer, listening);
        // "Starts with m" helps nobody choose between mā, mǎ and mà. A listening clue comes before anything is ruled out.
        if (ruleOut != null && clue != null && fitsEveryAnswer(
                item, clue, answer, listening ? wrong : wrong.subList(0, wrong.size() - 1))) {
            clue = null;
        }
        List<Step> rungs = new ArrayList<>(listening ? Arrays.asList(clue, ruleOut) : Arrays.asList(ruleOut, clue));
        rungs.removeIf(Objects::isNull);
        if (rungs.isEmpty()) {
            Step fallback = fallbackClue(answer, listening);
            if (fallback != null) {
                rungs.add(fallback);
            }
        }
        if (wrong.size() >= 3) {
            // Keep the answer and the first wrong one; rule out the rest.
            List<String> rest = wrong.subList(1, wrong.size());
            String firstWrong = wrong.getFirst();
            List<String> left = answerIndex == 0
                    ? Arrays.asList(answer.text(), firstWrong)
                    : Arrays.asList(firstWrong, answer.text());
            rungs.add(new Step("TWO_LEFT", left, List.of(), null, null, rest));
        }
        return rungs;
    }

    /** A first sound or letter that the answer shares with every wrong one. */
    private static boolean fitsEveryAnswer(
            GradableItem item, Step clue, ChoiceOptionDto answer, List<String> wrong) {
        // The choices of a typed word are look-alikes spelt with its letters (PracticeCatalog), and have no pinyin.
        boolean spelledAlike = item.type() == LearnQuestionType.HANZI && answer.pinyin() == null;
        return switch (clue.kind()) {
            case "FIRST_SOUND" -> spelledAlike || wrong.stream().allMatch(text -> {
                String pinyin = LearnAnswers.pinyinOf(item.options(), text);
                List<String> syllables = Pinyin.syllables(
                        pinyin != null || HAN.matcher(text).find() ? pinyin : text);
                return !syllables.isEmpty() && firstSound(syllables.getFirst()).equals(clue.text());
            });
            case "FIRST_LETTER" -> wrong.stream().map(HintBuilder::firstLetter).allMatch(
                    letter -> letter != null && letter.words().equals(firstLetter(answer.text()).words()));
            default -> false;
        };
    }

    /** Fallback rung for a valid 2-option Hanzi question that has neither pinyin nor a maskable explanation. */
    private static Step fallbackClue(ChoiceOptionDto answer, boolean listening) {
        Step initial = firstLetter(answer.text());
        if (initial == null && listening) {
            return new Step("LISTEN_SLOW", List.of(), List.of(), null, null, List.of());
        }
        return initial;
    }

    /** The middle step of a choice: the explanation without the answer, else the answer's first sound or letter. */
    private static Step clue(GradableItem item, ChoiceOptionDto answer, boolean listening) {
        String extraMaskPinyin = item.type() == LearnQuestionType.HANZI ? item.pinyin() : null;
        String masked = maskedExplanation(
                item.explanation(), answer, item.hanzi(), item.pinyin(), item.meaning(), extraMaskPinyin);
        if (masked != null && !listening) {
            return new Step("CLUE", List.of(), List.of(), masked, null, List.of());
        }
        List<String> syllables = Pinyin.syllables(soundSource(item, answer, listening));
        // Listening prefers the first sound to the explanation.
        if (!syllables.isEmpty()) {
            String sound = firstSound(syllables.getFirst());
            // Initial drills can ask for "sh" itself. A sound hint would give the entire answer.
            if (!sound.equals(Pinyin.typed(answer.text()))) {
                return new Step("FIRST_SOUND", List.of(), List.of(), sound, syllables.size(), List.of());
            }
        }
        if (masked != null) {
            return new Step("CLUE", List.of(), List.of(), masked, null, List.of());
        }
        return HAN.matcher(answer.text()).find() ? null : firstLetter(answer.text());
    }

    /** Count letters as graded. Punctuation or a combining accent cannot hide a one-letter answer. */
    private static Step firstLetter(String answer) {
        String text = LearnAnswers.normalize(answer);
        if (text.codePointCount(0, text.length()) < 2) {
            return null;
        }
        String firstLetter = Character.toString(text.codePointAt(0)).toUpperCase(Locale.ROOT);
        return new Step("FIRST_LETTER", List.of(firstLetter), List.of(), null, null, List.of());
    }

    private static String soundSource(GradableItem item, ChoiceOptionDto answer, boolean listening) {
        if (answer.pinyin() != null && !answer.pinyin().isBlank() && (!listening || startsRecording(item, answer))) {
            return answer.pinyin();
        }
        if (listening || item.type() == LearnQuestionType.HANZI) {
            // Unit 1 Learn listening options carry pinyin directly in option text (or on the item) with no separate
            // pinyin field; Practice listening sets (type == null) often have English options that are not pinyin.
            if (item.pinyin() != null && !item.pinyin().isBlank()) {
                return item.pinyin();
            }
            return item.type() == LearnQuestionType.LISTEN_CHOOSE
                    && answer.text() != null && !HAN.matcher(answer.text()).find()
                    ? answer.text() : null;
        }
        if (item.type() == LearnQuestionType.PINYIN
                && answer.text() != null
                && Pinyin.typed(answer.text()).length() >= 2) {
            // Derive a tone-free first sound for PINYIN answers so hints never leak tone diacritics or 1-letter answers.
            return answer.text();
        }
        return null;
    }

    /** A practice question can ask about a longer recording ("What does she want?"): its answer is not what begins it. */
    private static boolean startsRecording(GradableItem item, ChoiceOptionDto answer) {
        return item.type() != null || item.audioText() == null
                || LearnAnswers.normalize(item.audioText()).startsWith(LearnAnswers.normalize(answer.text()));
    }

    /**
     * The explanation with the answer (and its pinyin) replaced by {@link #BLANK}, when it names the answer and still
     * says something without it. Null otherwise: an explanation that does not name the answer may give it away in
     * other words, and one that is mostly the answer is no clue. Case is ignored beyond ASCII too, so "Café" or a
     * capital tone-marked "Ài" opening a sentence is masked like its lower-case spelling.
     */
    static String maskedExplanation(
            String explanation,
            ChoiceOptionDto answer,
            String promptHanzi,
            String promptPinyin,
            String promptMeaning,
            String extraMaskPinyin) {
        if (explanation == null || explanation.isBlank() || answer.text() == null || answer.text().isBlank()) {
            return null;
        }
        // Fold width and combining tone marks as grading does, including within the same explanation.
        String normalized = clueText(explanation);
        Matcher answerInExplanation = anyCase(answer.text()).matcher(normalized);
        if (!answerInExplanation.find()) {
            return null;
        }
        String masked = answerInExplanation.replaceAll(BLANK);
        if (answer.pinyin() != null && !answer.pinyin().isBlank()) {
            masked = anyCase(answer.pinyin()).matcher(masked).replaceAll(BLANK);
        }
        if (extraMaskPinyin != null && !extraMaskPinyin.isBlank()) {
            masked = anyCase(extraMaskPinyin).matcher(masked).replaceAll(BLANK);
        }
        // Exclude prompt fields already shown to the learner so vacuous templates ("茶 (chá) means “___”.") fall back
        // to FIRST_LETTER / FIRST_SOUND rather than returning an uninformative CLUE.
        String informative = masked.replace(BLANK, "");
        informative = removePromptField(informative, promptHanzi);
        informative = removePromptField(informative, promptPinyin);
        informative = removePromptField(informative, promptMeaning);
        String rest = informative.replaceAll("[\\s\\p{P}]", "");
        return rest.length() >= 8 ? masked.strip() : null;
    }

    private static String removePromptField(String text, String field) {
        if (field == null || field.isBlank()) {
            return text;
        }
        return anyCase(field).matcher(text).replaceAll("");
    }

    private static String clueText(String text) {
        String visible = TextUtils.stripControlAndFormat(TextUtils.collapseWhitespaceToNull(text));
        return visible == null ? "" : Normalizer.normalize(visible, Normalizer.Form.NFKC);
    }

    /** The text, stripped, as a case-insensitive literal with word boundaries on non-Han letter/digit edges. */
    private static Pattern anyCase(String text) {
        String stripped = clueText(text);
        if (stripped.isEmpty()) {
            return Pattern.compile("(?!)");
        }
        String pattern = Pattern.quote(stripped);
        if (TextUtils.isNonHanLetterOrDigit(stripped.codePointAt(0))) {
            pattern = "(?<!" + NON_HAN_WORD + ")" + pattern;
        }
        if (TextUtils.isNonHanLetterOrDigit(stripped.codePointBefore(stripped.length()))) {
            pattern = pattern + "(?!" + NON_HAN_WORD + ")";
        }
        return Pattern.compile(pattern, Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }

    private static List<Step> sentenceLadder(GradableItem item) {
        List<String> answer = LearnAnswers.tiles(item.answer());
        if (answer.size() < 2) {
            return List.of();
        }
        // The player disables tiles by text. Keep spare copies, spellings and other wordings accepted by the grader.
        Set<String> required = answer.stream().map(LearnAnswers::normalize).collect(Collectors.toSet());
        List<String> accepted = LearnAnswers.translations(item.type(), item.answer());
        List<String> extra = item.tiles().stream()
                .filter(tile -> !required.contains(LearnAnswers.normalize(tile))
                        && accepted.stream().noneMatch(sentence -> sentence.contains(LearnAnswers.normalize(tile))))
                .distinct().toList();
        List<Step> rungs = new ArrayList<>();
        rungs.add(new Step("FIRST_TILE", List.of(answer.get(0)), List.of(), null, null, List.of()));
        if (!extra.isEmpty()) {
            rungs.add(new Step("LEAVE_OUT", extra, List.of(), null, null, extra));
        } else if (answer.size() > 3) {
            rungs.add(new Step("ORDER_START", List.copyOf(answer.subList(0, 2)), List.of(), null, null, List.of()));
        }
        if (answer.size() > 2) {
            rungs.add(new Step("ORDER_START", List.copyOf(answer.subList(0, answer.size() - 1)), List.of(), null, null,
                    List.of()));
        }
        return rungs;
    }

    /** A syllable's initial, or its first letter when it starts with a vowel. */
    private static String firstSound(String syllable) {
        String initial = Pinyin.initial(syllable);
        return initial.isEmpty() ? syllable.substring(0, 1) : initial;
    }

    private static List<String> pinyinList(String pinyin) {
        return pinyin == null || pinyin.isBlank() ? List.of() : List.of(pinyin);
    }
}
