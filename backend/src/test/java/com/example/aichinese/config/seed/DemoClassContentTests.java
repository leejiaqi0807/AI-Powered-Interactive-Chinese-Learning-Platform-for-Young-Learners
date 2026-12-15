package com.example.aichinese.config.seed;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;

import com.example.aichinese.config.seed.DemoClassContent.LessonSpec;
import com.example.aichinese.config.seed.DemoClassContent.Option;
import com.example.aichinese.config.seed.DemoClassContent.Question;
import com.example.aichinese.config.seed.DemoClassContent.UnitSpec;
import com.example.aichinese.config.seed.DemoClassContent.Word;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.util.TextUtils;

/** Every demo class lesson against the prototype's lesson rule. */
class DemoClassContentTests {

    private static final List<List<UnitSpec>> CLASSES = List.of(
            DemoClassContent.CAMPUS_LIFE,
            DemoClassContent.MANDARIN_FOUNDATIONS,
            DemoClassContent.THROUGH_FILM,
            DemoClassContent.EVERYDAY_CONVERSATIONS,
            DemoClassContent.TRAVEL,
            DemoClassContent.SHOPPING_AND_PRICES,
            DemoClassContent.STUDY_ABROAD,
            DemoClassContent.BASIC_WORK,
            DemoClassContent.SERVING_CUSTOMERS);

    @Test
    void everyClassHasTwoUnitsAndFourToSixLessons() {
        assertThat(CLASSES).allSatisfy(units -> {
            assertThat(units).hasSize(2);
            assertThat(lessonCount(units)).isBetween(4, 6);
        });
        assertThat(lessonCount(DemoClassContent.CAMPUS_LIFE)).isEqualTo(5);
        assertThat(lessonCount(DemoClassContent.THROUGH_FILM)).isEqualTo(6);
        assertThat(lessonCount(DemoClassContent.EVERYDAY_CONVERSATIONS)).isEqualTo(4);
    }

    @Test
    void everyLessonFollowsTheLessonRule() {
        lessons().forEach(lesson -> {
            String where = lesson.title();
            assertThat(lesson.video()).as(where).isNotBlank();
            assertThat(lesson.phrases().size()).as(where).isBetween(3, 5);
            assertThat(lesson.phrases().stream().filter(DemoClassContentTests::isSentence).count()).as(where).isGreaterThanOrEqualTo(2);
            assertThat(lesson.flashcards()).as(where).isNotBlank();
            assertThat(lesson.trace()).as(where).hasSize(2)
                    .allSatisfy(word -> assertThat(word.chinese().codePoints().count()).isOne());
            assertThat(lesson.matching()).as(where).isNotBlank();
            assertThat(lesson.pairs()).as(where).hasSize(4)
                    .allSatisfy(pair -> assertThat(pair.pinyin()).isNotBlank());

            List<Question> quiz = DemoClassContent.quiz(lesson);
            assertThat(quiz).as(where).hasSize(5);
            assertThat(quiz).as(where).filteredOn(question -> question.type() == QuizQuestionType.LISTEN_CHOOSE).hasSize(1);
            quiz.forEach(question -> {
                String context = where + ": " + question.text();
                List<Option> options = question.options();
                assertThat(options.size()).as(context).isBetween(3, 4);
                assertThat(options).as(context).filteredOn(Option::correct).hasSize(1);
                assertThat(options).as(context).extracting(option -> TextUtils.optionLabelKey(option.text()))
                        .doesNotContain("").doesNotHaveDuplicates();
                assertThat(question.explanation()).as(context).isNotBlank();
                assertThat(question.spoken() != null).as(context).isEqualTo(question.type() == QuizQuestionType.LISTEN_CHOOSE);
            });
        });
    }

    @Test
    void generatedQuizzesVaryTheAnswerPositionsAcrossLessonsAndStayReproducible() {
        var generated = lessons().filter(lesson -> lesson.quiz().isEmpty()).toList();
        for (var lesson : generated) {
            assertThat(DemoClassContent.quiz(lesson)).isEqualTo(DemoClassContent.quiz(lesson));
        }
        for (int index = 0; index < 5; index++) {
            int question = index;
            var positions = generated.stream()
                    .map(lesson -> DemoClassContent.quiz(lesson).get(question))
                    .map(DemoClassContentTests::answerPosition)
                    .distinct().toList();
            assertThat(positions).as("question %d across generated lessons", index + 1).hasSizeGreaterThanOrEqualTo(3);
        }
    }

    private static int answerPosition(Question question) {
        return question.options().indexOf(question.options().stream().filter(Option::correct).findFirst().orElseThrow());
    }

    @Test
    void theRightAnswerIsNotAlwaysInTheSamePlace() {
        lessons().forEach(lesson -> assertThat(DemoClassContent.quiz(lesson).stream()
                .map(DemoClassContentTests::answerPosition)
                        .distinct()
                        .count())
                .as(lesson.title())
                .isGreaterThan(1));
    }

    @Test
    void marketLessonTeachesMetricWeightsInThePhraseAndQuiz() {
        LessonSpec market = lessons().filter(lesson -> lesson.title().equals("Numbers at the Market"))
                .findFirst().orElseThrow();
        assertThat(market.phrases()).contains(new Word("半公斤多少钱？", "bàn gōngjīn duōshao qián?", "How much for half a kilo?"));
        Question unit = DemoClassContent.quiz(market).stream()
                .filter(question -> question.text().equals("What does 公斤 mean?"))
                .findFirst().orElseThrow();
        assertThat(unit.options()).filteredOn(Option::correct).extracting(Option::text).containsExactly("kilogram");
    }

    @Test
    void meetingClassmatesIsTheLessonOfThePrototype() {
        LessonSpec lesson = DemoClassContent.MEETING_CLASSMATES;
        assertThat(lesson.video()).isEqualTo("Meeting a classmate");
        assertThat(lesson.phrases()).extracting(Word::chinese)
                .containsExactly("你叫什么名字？", "我叫 Amira。", "你是学生吗？", "我是大学生。", "认识你很高兴。");
        assertThat(lesson.flashcards()).isEqualTo("Classmate Phrases");
        assertThat(lesson.matching()).isEqualTo("Match the Answers");
        Question reply = lesson.quiz().get(0);
        assertThat(reply.options()).extracting(Option::correct).containsExactly(false, true, false, false);
        assertThat(reply.hint()).isNotBlank();
    }

    private static int lessonCount(List<UnitSpec> units) {
        return units.stream().mapToInt(unit -> unit.lessons().size()).sum();
    }

    private static boolean isSentence(Word phrase) {
        return phrase.chinese().endsWith("。") || phrase.chinese().endsWith("？") || phrase.chinese().endsWith("！");
    }

    private static Stream<LessonSpec> lessons() {
        return Stream.concat(
                CLASSES.stream().flatMap(List::stream).flatMap(unit -> unit.lessons().stream()),
                Stream.of(DemoClassContent.LANTERN_FESTIVAL));
    }
}
