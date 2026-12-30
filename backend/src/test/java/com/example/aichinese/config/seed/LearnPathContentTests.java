package com.example.aichinese.config.seed;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.seed.LearnPathContent.LessonSpec;
import com.example.aichinese.config.seed.LearnPathContent.Sentence;
import com.example.aichinese.config.seed.LearnPathContent.UnitSpec;
import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.LearnQuestionType;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.service.learn.LearnAnswers;

/** The path against the prototype's "Library · Curriculum": its shape, and exercises built only from what was taught. */
class LearnPathContentTests {

    private static final List<UnitSpec> PATH = LearnPathContent.units();

    @Test
    void thePathHasTheUnitsAndLessonCountsOfTheCurriculum() {
        assertThat(PATH).extracting(unit -> unit.title() + " · " + unit.titleZh()).containsExactly(
                "Pinyin and tones · 拼音",
                "Characters and first words · 汉字",
                "First sentences · 是 不 吗",
                "Questions and counting · 什么 个",
                "Time and completed actions · 了 以后",
                "Comparing · 比 更 最",
                "Actions and experience · 正在 过",
                "Abilities and reasons · 会 能 因为",
                "Getting around town · 问路与换乘",
                "Everyday requests and solutions · 请求与解决问题",
                "Planning a team project · 工作沟通与协作",
                "Discussing choices and trade-offs · 表达观点与权衡");
        // Lessons (reviews included) and, apart, the optional bonus chests, as the path counts them.
        assertThat(PATH).extracting(LearnPathContentTests::lessonCount).containsExactly(7, 5, 7, 6, 5, 5, 5, 5, 4, 4, 4, 4);
        assertThat(PATH).extracting(LearnPathContentTests::bonusCount).containsExactly(1, 1, 1, 0, 1, 1, 0, 1, 0, 0, 0, 0);
        assertThat(PATH).extracting(UnitSpec::level).containsExactly(1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 4, 4);
        assertThat(PATH).extracting(UnitSpec::status).containsExactly(
                PublishStatus.PUBLISHED, PublishStatus.PUBLISHED, PublishStatus.PUBLISHED, PublishStatus.PUBLISHED,
                PublishStatus.PUBLISHED, PublishStatus.PUBLISHED, PublishStatus.DRAFT, PublishStatus.DRAFT,
                PublishStatus.PUBLISHED, PublishStatus.PUBLISHED, PublishStatus.PUBLISHED, PublishStatus.PUBLISHED);
        assertThat(PATH.get(3).lessons().getLast().kind()).isEqualTo(LearnLessonKind.CHECKPOINT);
    }

    @Test
    void advancedGuidebooksHaveAnExampleAndTipForEachLesson() {
        assertThat(PATH).filteredOn(unit -> unit.level() >= 3).hasSize(4).allSatisfy(unit -> {
            assertThat(unit.phrases()).hasSize(unit.regularLessons().size()).allSatisfy(phrase -> {
                assertThat(phrase.hanzi()).isNotBlank();
                assertThat(phrase.pinyin()).isNotBlank();
                assertThat(phrase.meaning()).isNotBlank();
            });
            assertThat(unit.tips()).hasSize(unit.phrases().size()).allSatisfy(tip -> assertThat(tip).isNotBlank());
        });
        assertThat(PATH.get(8).phrases().getFirst().hanzi()).isEqualTo("酒店离地铁站远吗？");
    }

    @Test
    void levelOneLessonsAreThoseOfTheTable() {
        assertThat(titles(0)).containsExactly("The four tones · 声调", "Simple finals · a o e i u ü",
                "Initials 1 · b p m f and more", "Initials 2 · zh ch sh and more", "Bonus chest",
                "Compound finals · ai ei ao ou", "Nasal finals · an en ang eng", "Unit 1 review");
        assertThat(titles(1)).containsExactly("Strokes and order · 笔画", "First words · 你好 谢谢 再见", "Pronouns · 我 你 他",
                "Numbers 1–10 · 一 二 三", "Bonus chest", "Unit 2 review");
        assertThat(titles(2)).containsExactly("Word order · 我 喝 水", "To be, to be called · 是 叫", "Saying no · 不",
                "Questions · 吗 呢", "Have and my · 有 没 的", "Want · 想 要", "Bonus chest", "Unit 3 review");
        assertThat(titles(3)).containsExactly("Describing · 很 + adjective", "Question words · 什么 谁 哪儿 在",
                "Numbers and time · 11–99", "Measure words · 个 杯 本", "How many · 几 多少", "Unit 4 review", "HSK 1 checkpoint");
    }

    @Test
    void everyQuestionHasItsAnswerAmongDifferentOptions() {
        for (UnitSpec unit : PATH) {
            for (LessonSpec lesson : unit.lessons()) {
                List<LearnQuestionGenerator.Question> questions = LearnQuestionGenerator.questionsFor(unit, lesson, PATH);
                String where = lesson.title() + " of unit " + unit.number();
                assertThat(questions).as(where).isNotEmpty();
                if (lesson.kind() == LearnLessonKind.CHECKPOINT) {
                    assertThat(questions).as(where).hasSize(10);
                } else if (lesson.kind() == LearnLessonKind.REVIEW) {
                    assertThat(questions).as(where).hasSize(8);
                } else {
                    assertThat(questions.size()).as(where).isBetween(5, 8);
                }
                Set<Integer> positions = new HashSet<>();
                for (LearnQuestionGenerator.Question question : questions) {
                    assertThat(question.explanation()).as(where).isNotBlank();
                    assertThat(question.audioText()).as(where).isNotBlank();
                    if (question.type().buildsFromTiles()) {
                        List<String> tiles = LearnAnswers.readTiles(question.choices());
                        List<String> answer = LearnAnswers.tiles(question.answer());
                        assertThat(tiles).as(where + ": " + question.answer())
                                .containsAll(answer).doesNotHaveDuplicates();
                        String initialOrder = String.join(" ", tiles.subList(0, answer.size()));
                        assertThat(LearnAnswers.isCorrect(question.type(), question.answer(), initialOrder))
                                .as(where + " already shows the answer: " + initialOrder).isFalse();
                    } else {
                        List<String> options = LearnAnswers.readOptions(question.choices()).stream().map(ChoiceOptionDto::text).toList();
                        positions.add(options.indexOf(question.answer()));
                        assertThat(options).as(where + ": " + question.answer())
                                .hasSizeBetween(2, 4).contains(question.answer())
                                .extracting(LearnAnswers::normalize).doesNotContain("").doesNotHaveDuplicates();
                    }
                }
                assertThat(positions).as(where).hasSizeGreaterThan(1);
            }
        }
    }

    /** A checkpoint leaves out the questions about a unit that is not published, so each of them names its unit. */
    @Test
    void checkpointQuestionsNameTheUnitTheyAreAbout() {
        Map<Integer, List<Integer>> units = new HashMap<>();
        for (UnitSpec unit : PATH) {
            for (LessonSpec lesson : unit.lessons()) {
                List<Integer> about = LearnQuestionGenerator.questionsFor(unit, lesson, PATH).stream()
                        .map(LearnQuestionGenerator.Question::sourceUnit).toList();
                if (lesson.kind() == LearnLessonKind.CHECKPOINT) {
                    units.put(unit.number(), about);
                } else {
                    assertThat(about).as(lesson.title()).containsOnlyNulls();
                }
            }
        }
        assertThat(units).isEqualTo(Map.of(
                4, List.of(1, 1, 2, 2, 3, 3, 4, 4, 2, 3),
                10, List.of(9, 9, 9, 9, 10, 10, 10, 10, 10, 10)));
    }

    @Test
    void pronunciationLessonsDoNotRepeatOneAnswerPattern() {
        UnitSpec unit = PATH.getFirst();
        var patterns = unit.lessons().stream()
                .filter(lesson -> lesson.kind() == LearnLessonKind.LESSON)
                .map(lesson -> LearnQuestionGenerator.questionsFor(unit, lesson, PATH).stream()
                        .filter(question -> !question.type().buildsFromTiles())
                        .map(question -> LearnAnswers.readOptions(question.choices()).stream()
                                .map(ChoiceOptionDto::text).toList().indexOf(question.answer()))
                        .toList())
                .toList();
        assertThat(patterns).doesNotHaveDuplicates();
    }

    @Test
    void listeningExercisesVaryAnswerPositionsAcrossSets() {
        var sets = PracticeSetContent.sets().stream()
                .filter(set -> set.type() == PracticeType.LISTENING)
                .map(set -> set.request().items())
                .toList();
        for (int i = 0; i < sets.getFirst().size(); i++) {
            int position = i;
            assertThat(sets.stream().map(set -> set.get(position).correctIndex()).distinct())
                    .as("question %d across listening sets", i + 1).hasSizeGreaterThanOrEqualTo(3);
        }
    }

    @Test
    void pronunciationLessonsAskOnlyForPinyinAndWhatYouHear() {
        UnitSpec unit = PATH.get(0);
        for (LessonSpec lesson : unit.lessons()) {
            List<LearnQuestionGenerator.Question> questions = LearnQuestionGenerator.questionsFor(unit, lesson, PATH);
            for (LearnQuestionGenerator.Question question : questions) {
                assertThat(question.type()).as(lesson.title())
                        .isIn(LearnQuestionType.PINYIN, LearnQuestionType.LISTEN_CHOOSE, LearnQuestionType.LISTEN_BUILD);
            }
            if (lesson.kind() == LearnLessonKind.LESSON || lesson.kind() == LearnLessonKind.BONUS) {
                assertThat(questions).as(lesson.title())
                        .extracting(question -> question.type() + ":" + question.hanzi())
                        .doesNotHaveDuplicates();
            }
        }
        LessonSpec initials = unit.lessons().get(2);
        LearnQuestionGenerator.Question sample = LearnQuestionGenerator.questionsFor(unit, initials, PATH).get(0);
        assertThat(sample.type()).isEqualTo(LearnQuestionType.PINYIN);
        assertThat(sample.hanzi()).isEqualTo("爸");
        assertThat(LearnAnswers.readOptions(sample.choices())).extracting(ChoiceOptionDto::text).containsExactly("bà", "pà", "mà");
    }

    /** Published lessons must work even if students never see draft units or open bonus chests. */
    @Test
    void sentencesUseOnlyWhatWasTaught() {
        Set<Integer> published = new HashSet<>();
        for (UnitSpec unit : PATH) {
            Set<Integer> mandatoryCharacters = unit.status() == PublishStatus.PUBLISHED ? published : new HashSet<>(published);
            for (LessonSpec lesson : unit.lessons()) {
                Set<Integer> allowedCharacters = new HashSet<>(mandatoryCharacters);
                lesson.words().forEach(word -> word.hanzi().codePoints().forEach(allowedCharacters::add));
                if (lesson.kind() != LearnLessonKind.BONUS) {
                    mandatoryCharacters.addAll(allowedCharacters);
                }
                for (Sentence sentence : lesson.sentences()) {
                    for (String tile : LearnAnswers.tiles(sentence.tiles())) {
                        String clean = tile.replace("，", "");
                        boolean latin = clean.chars().allMatch(Character::isLetter)
                                && clean.chars().noneMatch(letter -> Character.UnicodeScript.of(letter) == Character.UnicodeScript.HAN);
                        boolean known = clean.codePoints().allMatch(allowedCharacters::contains);
                        assertThat(latin || known).as("“" + tile + "” in " + sentence.tiles() + " (" + lesson.title() + ")").isTrue();
                    }
                }
            }
        }
    }

    /** A distractor is never something taught after the stop (or in a skipped optional bonus chest). */
    @Test
    void distractorsComeOnlyFromWhatWasTaught() {
        TaughtVocabulary published = new TaughtVocabulary();
        for (UnitSpec unit : PATH) {
            TaughtVocabulary mandatory = unit.status() == PublishStatus.PUBLISHED ? published : published.copy();
            for (LessonSpec lesson : unit.lessons()) {
                TaughtVocabulary allowed = lesson.kind() == LearnLessonKind.BONUS ? mandatory.copy() : mandatory;
                allowed.record(lesson);

                for (LearnQuestionGenerator.Question question : LearnQuestionGenerator.questionsFor(unit, lesson, PATH)) {
                    String context = unit.number() + ":" + lesson.title() + " (" + question.type() + ")";
                    if (question.type().buildsFromTiles()) {
                        if (!lesson.isPronunciation()) {
                            Set<String> answerTiles = new HashSet<>(LearnAnswers.tiles(question.answer()));
                            List<String> extraTiles = LearnAnswers.readTiles(question.choices()).stream()
                                    .filter(tile -> !answerTiles.contains(tile))
                                    .toList();
                            assertThat(extraTiles).as(context).allMatch(allowed.hanzi()::contains);
                        }
                        continue;
                    }
                    List<ChoiceOptionDto> options = LearnAnswers.readOptions(question.choices());
                    assertThat(options.stream().filter(option -> option.pinyin() != null).map(ChoiceOptionDto::text))
                            .as(context).allMatch(allowed.hanzi()::contains);
                    if (question.type() == LearnQuestionType.MEANING) {
                        assertThat(options).as(context).extracting(ChoiceOptionDto::text).allMatch(allowed.meanings()::contains);
                    } else if (question.type() == LearnQuestionType.PINYIN) {
                        Set<String> validPinyins = allowed.pinyinsFor(question.hanzi());
                        assertThat(options).as(context).extracting(ChoiceOptionDto::text).allMatch(validPinyins::contains);
                    }
                }
            }
        }
    }

    private record TaughtVocabulary(
            Set<String> hanzi, Set<String> meanings, Set<String> pinyins, Map<String, Set<String>> soundDrillPinyins) {

        TaughtVocabulary() {
            this(new HashSet<>(), new HashSet<>(), new HashSet<>(), new HashMap<>());
        }

        TaughtVocabulary copy() {
            return new TaughtVocabulary(
                    new HashSet<>(hanzi),
                    new HashSet<>(meanings),
                    new HashSet<>(pinyins),
                    new HashMap<>(soundDrillPinyins));
        }

        void record(LessonSpec lesson) {
            lesson.words().forEach(word -> {
                hanzi.add(word.hanzi());
                meanings.add(word.meaning());
                pinyins.add(word.pinyin());
                if (word.isSoundDrill()) {
                    Set<String> curated = new HashSet<>(word.wrongPinyin());
                    curated.add(word.pinyin());
                    soundDrillPinyins.put(word.hanzi(), curated);
                }
            });
            lesson.sentences().forEach(sentence -> meanings.add(sentence.meaning()));
        }

        Set<String> pinyinsFor(String character) {
            return soundDrillPinyins.getOrDefault(character, pinyins);
        }
    }

    @Test
    void aListeningQuestionNeverOffersAWordThatSoundsTheSame() {
        for (UnitSpec unit : PATH) {
            for (LessonSpec lesson : unit.lessons()) {
                for (LearnQuestionGenerator.Question question : LearnQuestionGenerator.questionsFor(unit, lesson, PATH)) {
                    if (question.type() == LearnQuestionType.LISTEN_CHOOSE) {
                        List<String> heard = LearnAnswers.readOptions(question.choices()).stream()
                                .map(option -> option.pinyin() != null ? option.pinyin() : option.text())
                                .map(LearnAnswers::normalize)
                                .toList();
                        assertThat(heard).as(lesson.title() + ": " + question.answer()).doesNotHaveDuplicates();
                    }
                }
            }
        }
    }

    /** A sentence reads as its tiles joined by the shared rule (LearnAnswers.joinTiles), then its punctuation. */
    @Test
    void aSentenceIsItsJoinedTilesAndItsPunctuation() {
        assertThat(new Sentence("我 叫 Amira", "。", null, null, null).hanzi()).isEqualTo("我叫 Amira。");
        assertThat(new Sentence("教室 在 2 楼", "。", null, null, null).hanzi()).isEqualTo("教室在2楼。");
        assertThat(new Sentence("你 叫 什么 名字", "？", null, null, null).hanzi()).isEqualTo("你叫什么名字？");
    }

    private static int lessonCount(UnitSpec unit) {
        return (int) unit.lessons().stream()
                .filter(lesson -> lesson.kind() == LearnLessonKind.LESSON || lesson.kind() == LearnLessonKind.REVIEW)
                .count();
    }

    private static int bonusCount(UnitSpec unit) {
        return (int) unit.lessons().stream().filter(lesson -> lesson.kind() == LearnLessonKind.BONUS).count();
    }

    private static List<String> titles(int unit) {
        return PATH.get(unit).lessons().stream().map(LessonSpec::title).toList();
    }
}
