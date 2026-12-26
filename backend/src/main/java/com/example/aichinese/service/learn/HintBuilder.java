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
import com.example.aichinese.dto.learn.HintDto.Kind;
import com.example.aichinese.dto.learn.HintDto.Step;
import com.example.aichinese.entity.enums.AnswerKind;
import com.example.aichinese.entity.enums.LearnQuestionType;
import com.example.aichinese.util.TextUtils;

/**
 * Hints written from an item's own answer key, so a hint is never wrong and never gives the whole answer before the
 * last rung of its ladder. Each kind of item has a ladder from a light nudge to a strong one:
 * <ul>
 *   <li>a choice: rule out one wrong answer, then a clue (the explanation with the answer left out, or the first
 *   sound or letter of the answer), then only two answers left. A clue that fits every open answer is left out, so
 *   a question with two answers can have no hint at all;</li>
 *   <li>listening: the first sound to listen for, then rule out one wrong answer, then two left;</li>
 *   <li>a sentence of tiles: the first word, the words that do not belong (or the second word), then all but the
 *   last word in order;</li>
 *   <li>pinyin typing: the first sound and how many syllables, the initials of every syllable, then the pinyin to
 *   type;</li>
 *   <li>matching: the pair of the word the student is stuck on;</li>
 *   <li>tracing: the stroke-order rules.</li>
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
        List<String> initials = syllables.stream().map(Pinyin::firstSound).toList();
        List<Step> rungs = new ArrayList<>();
        rungs.add(textStep(Kind.FIRST_SOUND, initials.getFirst(), syllables.size()));
        if (syllables.size() > 1) {
            rungs.add(new Step(Kind.INITIALS, initials, List.of(), null, syllables.size(), List.of()));
        }
        rungs.add(textStep(Kind.TYPE_THIS, Pinyin.typed(item.pinyin()), syllables.size()));
        return rungs;
    }

    /** Matching: the pair of the word the student is stuck on. */
    static List<Step> pairLadder(GradableItem item) {
        return List.of(new Step(Kind.PAIR, List.of(item.hanzi(), item.answer()),
                pinyinList(item.pinyin()), null, null, List.of()));
    }

    /** Tracing: the order rules that hold for every character. The player already counts the strokes. */
    static List<Step> tracingLadder() {
        return List.of(wordStep(Kind.STROKE_ORDER, List.of()));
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
        if (selected.kind() == Kind.RULE_OUT) {
            selected = ladder.get(reached - 2);
        }
        List<String> ruledOut = ladder.subList(0, reached).stream()
                .flatMap(rung -> rung.ruledOut().stream())
                .distinct()
                .toList();
        return new Step(selected.kind(), selected.words(), selected.pinyin(), selected.text(), selected.count(), ruledOut);
    }

    // Ladders

    /** A rung that names words (or says it all by its kind) and rules nothing out. */
    private static Step wordStep(Kind kind, List<String> words) {
        return new Step(kind, words, List.of(), null, null, List.of());
    }

    /** A rung that gives a clue, or a sound with the number of syllables. */
    private static Step textStep(Kind kind, String text, Integer syllables) {
        return new Step(kind, List.of(), List.of(), text, syllables, List.of());
    }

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
        // The wrong answers still open at the clue. A listening clue comes before anything is ruled out.
        List<String> open = wrong;
        if (wrong.size() >= 2) {
            // The last wrong answer: the same one every time, so a second look gives the same first step.
            String out = wrong.getLast();
            ruleOut = new Step(Kind.RULE_OUT, List.of(out), pinyinList(LearnAnswers.pinyinOf(options, out)), null, null,
                    List.of(out));
            if (!listening) {
                open = wrong.subList(0, wrong.size() - 1);
            }
        }
        Step clue = clue(item, answer, listening);
        // "Starts with m" helps nobody choose between mā, mǎ and mà.
        if (clue != null && fitsEveryAnswer(item, clue, answer, open)) {
            clue = null;
        }
        List<Step> rungs = new ArrayList<>(listening ? Arrays.asList(clue, ruleOut) : Arrays.asList(ruleOut, clue));
        rungs.removeIf(Objects::isNull);
        if (rungs.isEmpty()) {
            Step fallback = fallbackClue(item, answer, wrong, listening);
            if (fallback != null) {
                rungs.add(fallback);
            }
        }
        if (wrong.size() >= 3) {
            // Keep the answer and the first wrong one; rule out the rest.
            List<String> rest = wrong.subList(1, wrong.size());
            String firstWrong = wrong.getFirst();
            List<String> left = answerIndex == 0
                    ? List.of(answer.text(), firstWrong)
                    : List.of(firstWrong, answer.text());
            rungs.add(new Step(Kind.TWO_LEFT, left, List.of(), null, null, rest));
        }
        return rungs;
    }

    /** A first sound or letter that the answer shares with every wrong one. */
    private static boolean fitsEveryAnswer(
            GradableItem item, Step clue, ChoiceOptionDto answer, List<String> wrong) {
        // The choices of a typed word are look-alikes spelt with its letters (PracticeCatalog), and have no pinyin.
        boolean spelledAlike = item.type() == LearnQuestionType.HANZI && answer.pinyin() == null;
        return switch (clue.kind()) {
            case FIRST_SOUND -> spelledAlike || wrong.stream().allMatch(text -> {
                String pinyin = LearnAnswers.pinyinOf(item.options(), text);
                List<String> syllables = Pinyin.syllables(
                        pinyin != null || HAN.matcher(text).find() ? pinyin : text);
                return !syllables.isEmpty() && Pinyin.firstSound(syllables.getFirst()).equals(clue.text());
            });
            case FIRST_LETTER -> wrong.stream().map(HintBuilder::firstLetter).allMatch(clue::equals);
            default -> false;
        };
    }

    /**
     * Two answers without a sound that tells them apart: the explanation of a recording, the first letter if only the
     * answer begins with it, or to listen again slowly. Null when none of them helps, and no hint is counted.
     */
    private static Step fallbackClue(
            GradableItem item, ChoiceOptionDto answer, List<String> wrong, boolean listening) {
        String masked = listening ? maskedExplanation(item, answer) : null;
        if (masked != null) {
            return textStep(Kind.CLUE, masked, null);
        }
        Step initial = firstLetter(answer.text());
        if (initial != null && !fitsEveryAnswer(item, initial, answer, wrong)) {
            return initial;
        }
        return listening ? wordStep(Kind.LISTEN_SLOW, List.of()) : null;
    }

    /** The middle step of a choice: the explanation without the answer, else the answer's first sound or letter. */
    private static Step clue(GradableItem item, ChoiceOptionDto answer, boolean listening) {
        String masked = maskedExplanation(item, answer);
        if (masked != null && !listening) {
            return textStep(Kind.CLUE, masked, null);
        }
        List<String> syllables = Pinyin.syllables(soundSource(item, answer, listening));
        // Listening prefers the first sound to the explanation.
        if (!syllables.isEmpty()) {
            String sound = Pinyin.firstSound(syllables.getFirst());
            // Initial drills can ask for "sh" itself. A sound hint would give the entire answer.
            if (!sound.equals(Pinyin.typed(answer.text()))) {
                return textStep(Kind.FIRST_SOUND, sound, syllables.size());
            }
        }
        if (masked != null) {
            return textStep(Kind.CLUE, masked, null);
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
        return wordStep(Kind.FIRST_LETTER, List.of(firstLetter));
    }

    private static String soundSource(GradableItem item, ChoiceOptionDto answer, boolean listening) {
        if (answer.pinyin() != null && (!listening || startsRecording(item, answer))) {
            return answer.pinyin();
        }
        if (listening || item.type() == LearnQuestionType.HANZI) {
            // Unit 1 Learn listening options carry pinyin directly in option text (or on the item) with no separate
            // pinyin field; Practice listening sets (type == null) often have English options that are not pinyin.
            if (item.pinyin() != null && !item.pinyin().isBlank()) {
                return item.pinyin();
            }
            return item.type() == LearnQuestionType.LISTEN_CHOOSE && !HAN.matcher(answer.text()).find()
                    ? answer.text() : null;
        }
        if (item.type() == LearnQuestionType.PINYIN && Pinyin.typed(answer.text()).length() >= 2) {
            // Derive a tone-free first sound for PINYIN answers so hints never leak tone diacritics or 1-letter answers.
            return answer.text();
        }
        return null;
    }

    /** A practice question can ask about a longer recording ("What does she want?"): its answer is not what begins it. */
    private static boolean startsRecording(GradableItem item, ChoiceOptionDto answer) {
        return item.type() != null
                || LearnAnswers.normalize(item.audioText()).startsWith(LearnAnswers.normalize(answer.text()));
    }

    /**
     * The explanation with the answer (and its pinyin) replaced by {@link #BLANK}, when it names the answer and still
     * says something without it. Null otherwise: an explanation that does not name the answer may give it away in
     * other words, and one that is mostly the answer is no clue. Case is ignored beyond ASCII too, so "Café" or a
     * capital tone-marked "Ài" opening a sentence is masked like its lower-case spelling.
     */
    static String maskedExplanation(GradableItem item, ChoiceOptionDto answer) {
        if (item.explanation() == null) {
            return null;
        }
        // Fold width and combining tone marks as grading does, including within the same explanation.
        Matcher answerInExplanation = anyCase(answer.text()).matcher(clueText(item.explanation()));
        if (!answerInExplanation.find()) {
            return null;
        }
        String masked = replacePhrase(answerInExplanation.replaceAll(BLANK), answer.pinyin(), BLANK);
        if (item.type() == LearnQuestionType.HANZI) {
            // The question asks for the characters, so its pinyin is the answer's.
            masked = replacePhrase(masked, item.pinyin(), BLANK);
        }
        // Exclude prompt fields already shown to the learner so vacuous templates ("茶 (chá) means “___”.") fall back
        // to FIRST_LETTER / FIRST_SOUND rather than returning an uninformative CLUE.
        String informative = masked.replace(BLANK, "");
        for (String shown : Arrays.asList(item.hanzi(), item.pinyin(), item.meaning())) {
            informative = replacePhrase(informative, shown, "");
        }
        String rest = informative.replaceAll("[\\s\\p{P}]", "");
        return rest.length() >= 8 ? masked.strip() : null;
    }

    private static String replacePhrase(String text, String phrase, String replacement) {
        return phrase == null ? text : anyCase(phrase).matcher(text).replaceAll(replacement);
    }

    private static String clueText(String text) {
        String visible = TextUtils.stripControlAndFormat(TextUtils.collapseWhitespaceToNull(text));
        return visible == null ? "" : Normalizer.normalize(visible, Normalizer.Form.NFKC);
    }

    /**
     * The text, stripped, as a case-insensitive literal with word boundaries on non-Han letter/digit edges. A missing
     * or blank text is found nowhere.
     */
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
        List<String> accepted = LearnAnswers.sentenceKeys(item.type(), item.answer());
        List<String> extra = item.tiles().stream().distinct().filter(tile -> {
            String word = LearnAnswers.normalize(tile);
            return !required.contains(word) && accepted.stream().noneMatch(sentence -> sentence.contains(word));
        }).toList();
        List<Step> rungs = new ArrayList<>();
        rungs.add(wordStep(Kind.FIRST_TILE, List.of(answer.getFirst())));
        if (!extra.isEmpty()) {
            rungs.add(new Step(Kind.LEAVE_OUT, extra, List.of(), null, null, extra));
        } else if (answer.size() > 3) {
            rungs.add(wordStep(Kind.ORDER_START, answer.subList(0, 2)));
        }
        if (answer.size() > 2) {
            rungs.add(wordStep(Kind.ORDER_START, answer.subList(0, answer.size() - 1)));
        }
        return rungs;
    }

    private static List<String> pinyinList(String pinyin) {
        return pinyin == null || pinyin.isBlank() ? List.of() : List.of(pinyin);
    }
}
