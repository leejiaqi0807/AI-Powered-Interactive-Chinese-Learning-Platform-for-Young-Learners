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

import com.example.aichinese.config.seed.LessonSeed.Word;
import com.example.aichinese.entity.CoursePackage;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.SystemSetting;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.entity.enums.RecordedVideoSourceType;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.LearningCategoryRepository;
import com.example.aichinese.repository.SystemSettingRepository;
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

        LessonSeed seed = new LessonSeed(entityManager, lesson, null);
        seed.phrases(spec.phrases());
        seed.flashcards("Review the five key phrases");
        seed.tracing(spec.trace());
        seed.matching("Match the words to their meanings", spec.pairs());
        createQuiz(seed, spec);
    }

    private void createQuiz(LessonSeed seed, Section spec) {
        Quiz quiz = seed.quiz();

        // Learners can revisit earlier questions. Keep the missing characters out of prompts and choices.
        Gap gap = spec.gap();
        Random random = new Random(spec.video().id().hashCode());
        List<Word> words = shuffled(spec.pairs(), random).stream()
                .filter(word -> !word.chinese().contains(gap.answer())).toList();
        Word meaning = words.getFirst();
        question(seed, quiz, 1, MATCH_WORD_MEANING, "What does “" + meaning.chinese() + "” mean here?",
                meaning.meaning(), gloss(meaning), shuffled(spec.pairs(), random).stream().map(Word::meaning).toList());
        Word sound = words.get(1);
        question(seed, quiz, 2, CHOOSE_PINYIN, "Which pinyin matches “" + sound.chinese() + "”?",
                sound.pinyin(), gloss(sound), shuffled(spec.pairs(), random).stream().map(Word::pinyin).toList());

        List<Word> phrases = spec.phrases().stream().filter(p -> !p.chinese().contains(gap.answer())).toList();
        Scenario scenario = spec.scenario();
        Word translation = shuffled(phrases, random).stream()
                .filter(p -> !p.chinese().equals(scenario.answer())).findFirst().orElseThrow();
        question(seed, quiz, 3, MULTIPLE_CHOICE, "What does “" + translation.chinese() + "” mean?",
                translation.meaning(), gloss(translation), shuffled(phrases, random).stream().map(Word::meaning).toList());
        question(seed, quiz, 4, MULTIPLE_CHOICE, scenario.prompt(), scenario.answer(), scenario.explanation(),
                shuffled(phrases, random).stream().map(Word::chinese).toList());
        Word sentence = spec.phrases().stream().filter(p -> p.chinese().equals(gap.sentence())).findFirst().orElseThrow();
        // Another word can fit the sentence as well, so the question says that it asks for the lesson's own.
        question(seed, quiz, 5, FILL_BLANK, "Complete this key phrase from the lesson. Type the missing Chinese characters. "
                + sentence.chinese().replace(gap.answer(), "___") + " (" + sentence.meaning() + ")",
                gap.answer(), gloss(sentence), List.of());
    }

    /** Draw prompts and order choices independently, with a reproducible sequence per lesson. */
    private static List<Word> shuffled(List<Word> words, Random random) {
        var copy = new ArrayList<>(words);
        Collections.shuffle(copy, random);
        return copy;
    }

    private static String gloss(Word word) {
        return word.chinese() + " (" + word.pinyin() + ") — " + word.meaning();
    }

    private void question(LessonSeed seed, Quiz quiz, int order, QuizQuestionType type, String prompt, String answer,
            String explanation, List<String> choices) {
        QuizQuestion question = new QuizQuestion();
        question.setQuestionType(type);
        question.setQuestionText(prompt);
        question.setCorrectAnswerText(answer);
        question.setExplanation(explanation);
        seed.question(quiz, order, question, choices);
    }
}
