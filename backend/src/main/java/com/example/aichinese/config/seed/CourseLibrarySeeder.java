package com.example.aichinese.config.seed;

import static com.example.aichinese.entity.enums.ContentStatus.PUBLISHED;
import static com.example.aichinese.entity.enums.QuizQuestionType.CHOOSE_PINYIN;
import static com.example.aichinese.entity.enums.QuizQuestionType.FILL_BLANK;
import static com.example.aichinese.entity.enums.QuizQuestionType.MATCH_WORD_MEANING;
import static com.example.aichinese.entity.enums.QuizQuestionType.MULTIPLE_CHOICE;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;

import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.LessonKeyPhrase;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.MatchingGameItem;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.SystemSetting;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.entity.enums.RecordedVideoSourceType;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.LearningCategoryRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.service.classes.TracingCharacters;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;

/** Install actual lessons once, after the topics exist. Admin edits and deletions survive subsequent starts. */
@Component
@Profile("local & !demo & !test & !prod & !production")
@ConditionalOnProperty(name = "app.course-library.enabled", havingValue = "true")
@Order(2)
@RequiredArgsConstructor
public class CourseLibrarySeeder implements CommandLineRunner {

    static final String INSTALLED = "mandarin_course_library_v1";

    private final SystemSettingRepository settings;
    private final CoursePackageRepository courses;
    private final LearningCategoryRepository categories;
    private final EntityManager entityManager;
    private final ObjectMapper mapper;

    record Course(String title, String topic, int bestAfterUnit, String description, List<Unit> units) {}
    record Unit(String title, List<Section> lessons) {}
    record Section(String title, Video video, List<Word> phrases, List<Word> pairs, List<Word> trace,
                   Scenario scenario, Gap gap) {}
    record Word(String chinese, String pinyin, String meaning) {}
    record Video(String id, String author, int seconds) {}
    record Scenario(String prompt, String answer, String explanation) {}
    record Gap(String sentence, String answer) {}

    static List<Course> library(ObjectMapper mapper) throws IOException {
        try (var input = new ClassPathResource("courses/mandarin.json").getInputStream()) {
            return mapper.readValue(input, new TypeReference<>() {});
        }
    }

    @Override
    @Transactional(rollbackFor = IOException.class)
    public void run(String... args) throws IOException {
        settings.lockForSeeding();
        if (settings.existsBySettingKey(INSTALLED) || courses.count() != 0) {
            return;
        }
        // Newest classes appear first in the catalogue.
        for (Course course : library(mapper).reversed()) {
            createClass(course);
        }
        SystemSetting marker = new SystemSetting();
        marker.setSettingKey(INSTALLED);
        marker.setSettingValue("installed");
        settings.save(marker);
    }

    private void createClass(Course spec) {
        CoursePackage course = new CoursePackage();
        course.setTitle(spec.title());
        course.setDescription(spec.description());
        course.setBestAfterUnit(spec.bestAfterUnit());
        course.setCategory(categories.findByName(spec.topic()).orElseThrow());
        course.setContentStatus(PUBLISHED);
        entityManager.persist(course);
        int order = 1;
        for (Unit chapter : spec.units()) {
            LearningModule unit = new LearningModule();
            unit.setTitle(chapter.title());
            unit.setCoursePackage(course);
            unit.setSortOrder(order++);
            entityManager.persist(unit);
            int position = 1;
            for (Section section : chapter.lessons()) {
                createLesson(unit, position++, section);
            }
        }
    }

    private void createLesson(LearningModule unit, int position, Section spec) {
        Lesson lesson = new Lesson();
        lesson.setModule(unit);
        lesson.setTitle(spec.title());
        lesson.setUnitPosition(position);
        lesson.setContentStatus(PUBLISHED);
        entityManager.persist(lesson);

        RecordedLessonVideo video = new RecordedLessonVideo();
        video.setLesson(lesson);
        video.setTitle(spec.title() + " · " + spec.video().author());
        video.setSourceType(RecordedVideoSourceType.EXTERNAL_URL);
        video.setExternalVideoUrl("https://www.youtube.com/watch?v=" + spec.video().id());
        video.setDurationSeconds(spec.video().seconds());
        entityManager.persist(video);

        int order = 1;
        for (Word word : spec.phrases()) {
            LessonKeyPhrase phrase = new LessonKeyPhrase();
            phrase.setLesson(lesson);
            phrase.setChinese(word.chinese());
            phrase.setPinyin(word.pinyin());
            phrase.setMeaning(word.meaning());
            phrase.setSortOrder(order++);
            entityManager.persist(phrase);
        }
        // Flashcards follow the lesson's key phrases until an editor customizes them.
        activity(new Flashcard(), lesson, "Review the five key phrases");
        TracingExercise tracing = new TracingExercise();
        TracingCharacters.write(tracing, spec.trace().stream()
                .map(word -> new ClassRequests.TraceCharacter(word.chinese(), word.pinyin(), word.meaning()))
                .toList());
        activity(tracing, lesson, "Trace " + spec.trace().getFirst().chinese() + " and " + spec.trace().getLast().chinese());
        MatchingGame matching = new MatchingGame();
        activity(matching, lesson, "Match the words to their meanings");
        order = 1;
        for (Word pair : spec.pairs()) {
            MatchingGameItem item = new MatchingGameItem();
            item.setMatchingGame(matching);
            item.setLeftText(pair.chinese());
            item.setPinyin(pair.pinyin());
            item.setRightText(pair.meaning());
            item.setSortOrder(order++);
            entityManager.persist(item);
        }
        createQuiz(lesson, spec);
    }

    private void activity(LessonActivity activity, Lesson lesson, String title) {
        activity.setTitle(title);
        activity.setLesson(lesson);
        activity.setContentStatus(PUBLISHED);
        entityManager.persist(activity);
    }

    private void createQuiz(Lesson lesson, Section spec) {
        Quiz quiz = new Quiz();
        quiz.setTitle(lesson.getTitle());
        quiz.setLesson(lesson);
        quiz.setHintsAllowed(true);
        quiz.setContentStatus(PUBLISHED);
        entityManager.persist(quiz);

        // Vary the vocabulary and choice positions but keep a fresh installation reproducible.
        Random random = new Random(spec.video().id().hashCode());
        List<Word> words = new ArrayList<>(spec.pairs());
        Collections.shuffle(words, random);
        Word meaning = words.get(0);
        question(quiz, 1, MATCH_WORD_MEANING, "What does “" + meaning.chinese() + "” mean here?",
                meaning.meaning(), gloss(meaning), words.stream().map(Word::meaning).toList());
        Word sound = words.get(1);
        Collections.shuffle(words, random);
        question(quiz, 2, CHOOSE_PINYIN, "Which pinyin matches “" + sound.chinese() + "”?",
                sound.pinyin(), gloss(sound), words.stream().map(Word::pinyin).toList());

        List<Word> phrases = new ArrayList<>(spec.phrases());
        Scenario scenario = spec.scenario();
        Gap gap = spec.gap();
        Collections.shuffle(phrases, random);
        Word translation = phrases.stream().filter(p -> !p.chinese().equals(scenario.answer())
                && !p.chinese().equals(gap.sentence())).findFirst().orElseThrow();
        question(quiz, 3, MULTIPLE_CHOICE, "What does “" + translation.chinese() + "” mean?",
                translation.meaning(), gloss(translation), phrases.stream().map(Word::meaning).toList());
        Collections.shuffle(phrases, random);
        question(quiz, 4, MULTIPLE_CHOICE, scenario.prompt(), scenario.answer(), scenario.explanation(),
                phrases.stream().map(Word::chinese).toList());
        Word sentence = phrases.stream().filter(p -> p.chinese().equals(gap.sentence())).findFirst().orElseThrow();
        question(quiz, 5, FILL_BLANK, "Type the missing Chinese characters. "
                + sentence.chinese().replace(gap.answer(), "___") + " (" + sentence.meaning() + ")",
                gap.answer(), gloss(sentence), List.of());
    }

    private static String gloss(Word word) {
        return word.chinese() + " (" + word.pinyin() + ") — " + word.meaning();
    }

    private void question(Quiz quiz, int order, QuizQuestionType type, String prompt, String answer,
            String explanation, List<String> choices) {
        QuizQuestion question = new QuizQuestion();
        question.setQuiz(quiz);
        question.setSortOrder(order);
        question.setPoints(2);
        question.setQuestionType(type);
        question.setQuestionText(prompt);
        question.setCorrectAnswerText(answer);
        question.setExplanation(explanation);
        entityManager.persist(question);
        int index = 1;
        for (String choice : choices) {
            QuizOption option = new QuizOption();
            option.setQuestion(question);
            option.setOptionText(choice);
            option.setCorrectOption(choice.equals(answer));
            option.setSortOrder(index++);
            entityManager.persist(option);
        }
    }
}
