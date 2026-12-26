package com.example.aichinese.config.seed;

import java.util.ArrayList;
import java.util.List;

import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.entity.Flashcard;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.LessonKeyPhrase;
import com.example.aichinese.entity.MatchingGame;
import com.example.aichinese.entity.MatchingGameItem;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.RecordedLessonVideo;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.base.LessonActivity;
import com.example.aichinese.entity.enums.RecordedVideoSourceType;
import com.example.aichinese.service.classes.TracingCharacters;

import jakarta.persistence.EntityManager;

/** Writes the ordered parts of a local or demo lesson, inheriting the lesson's publication status. */
record LessonSeed(EntityManager entityManager, Lesson lesson, User author) {

    record Word(String chinese, String pinyin, String meaning) {
        String explanation() {
            return chinese + " (" + pinyin + ") means “" + meaning + "”.";
        }
    }

    record SavedQuestion(QuizQuestion question, List<QuizOption> options) {
    }

    /** {@code seconds} is null for a link without a length of its own, such as a topic search. */
    RecordedLessonVideo video(String title, String url, Integer seconds) {
        RecordedLessonVideo video = new RecordedLessonVideo();
        video.setLesson(lesson);
        video.setTitle(title);
        video.setSourceType(RecordedVideoSourceType.EXTERNAL_URL);
        video.setExternalVideoUrl(url);
        video.setDurationSeconds(seconds);
        return persist(video);
    }

    void phrases(List<Word> words) {
        int order = 1;
        for (Word word : words) {
            LessonKeyPhrase phrase = new LessonKeyPhrase();
            phrase.setLesson(lesson);
            phrase.setChinese(word.chinese());
            phrase.setPinyin(word.pinyin());
            phrase.setMeaning(word.meaning());
            phrase.setSortOrder(order++);
            entityManager.persist(phrase);
        }
    }

    /** With no custom cards, the player follows the lesson's key phrases. */
    Flashcard flashcards(String title) {
        return activity(new Flashcard(), title);
    }

    private <T extends LessonActivity> T activity(T activity, String title) {
        activity.setTitle(title);
        activity.setCreatedByUser(author);
        activity.setContentStatus(lesson.getContentStatus());
        activity.setLesson(lesson);
        return persist(activity);
    }

    TracingExercise tracing(List<Word> characters) {
        TracingExercise tracing = new TracingExercise();
        String title = "Trace " + String.join(" and ", characters.stream().map(Word::chinese).toList());
        TracingCharacters.write(tracing, characters.stream()
                .map(word -> new ClassRequests.TraceCharacter(word.chinese(), word.pinyin(), word.meaning()))
                .toList());
        return activity(tracing, title);
    }

    MatchingGame matching(String title, List<Word> pairs) {
        MatchingGame matching = activity(new MatchingGame(), title);
        int order = 1;
        for (Word pair : pairs) {
            MatchingGameItem item = new MatchingGameItem();
            item.setMatchingGame(matching);
            item.setLeftText(pair.chinese());
            item.setPinyin(pair.pinyin());
            item.setRightText(pair.meaning());
            item.setSortOrder(order++);
            entityManager.persist(item);
        }
        return matching;
    }

    Quiz quiz() {
        Quiz quiz = new Quiz();
        quiz.setLesson(lesson);
        quiz.setTitle(lesson.getTitle());
        quiz.setHintsAllowed(true);
        quiz.setContentStatus(lesson.getContentStatus());
        return persist(quiz);
    }

    SavedQuestion question(Quiz quiz, int order, QuizQuestion question, List<String> choices) {
        question.setQuiz(quiz);
        question.setSortOrder(order);
        question.setPoints(2);
        entityManager.persist(question);

        List<QuizOption> options = new ArrayList<>(choices.size());
        for (String choice : choices) {
            QuizOption option = new QuizOption();
            option.setQuestion(question);
            option.setOptionText(choice);
            option.setCorrectOption(choice.equals(question.getCorrectAnswerText()));
            option.setSortOrder(options.size() + 1);
            options.add(persist(option));
        }
        return new SavedQuestion(question, options);
    }

    private <T> T persist(T entity) {
        entityManager.persist(entity);
        return entity;
    }
}
