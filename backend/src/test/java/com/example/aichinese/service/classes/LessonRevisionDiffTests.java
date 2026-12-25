package com.example.aichinese.service.classes;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.repository.QuizAttemptRepository;
import com.example.aichinese.repository.QuizOptionRepository;

class LessonRevisionDiffTests {

    @Test
    void comparesBothVersionsInOneBatchIncludingChangesOnlyToTheAnswerKey() {
        var content = mock(ClassContentSupport.class);
        var options = mock(QuizOptionRepository.class);
        var diff = new LessonRevisionDiff(content, options, mock(QuizAttemptRepository.class));
        Quiz copy = quizCopy(revision(1), 5);
        QuizQuestion published = new QuizQuestion();
        published.setId(11L);
        QuizQuestion revised = new QuizQuestion();
        revised.setId(12L);
        when(content.questionsByQuiz(List.of(5L, 105L))).thenReturn(Map.of(
                5L, List.of(published), 105L, List.of(revised)));
        QuizOption answer = new QuizOption();
        QuizOption revisedAnswer = new QuizOption();
        when(options.findForQuestions(anyCollection())).thenReturn(Map.of(
                11L, List.of(answer), 12L, List.of(revisedAnswer)));

        var versions = diff.questionVersions(copy);
        assertThat(versions.changed()).isFalse();
        revisedAnswer.setCorrectOption(true);
        assertThat(versions.changed()).isTrue();
        verify(content).questionsByQuiz(List.of(5L, 105L));
        verify(options).findForQuestions(argThat(batch -> batch.size() == 2 && batch.containsAll(List.of(published, revised))));
    }

    @Test
    void batchesOnlyUnchangedLessonsAndSkipsQuestionsWithSubmittedAttempts() {
        ClassContentSupport content = mock(ClassContentSupport.class);
        QuizAttemptRepository attempts = mock(QuizAttemptRepository.class);
        var diff = new LessonRevisionDiff(content, mock(QuizOptionRepository.class), attempts);
        Lesson renamed = revision(1);
        renamed.setTitle("New title");
        Lesson locked = revision(2);
        Lesson edited = revision(3);
        Quiz lockedCopy = quizCopy(locked, 20);
        Quiz editedCopy = quizCopy(edited, 30);
        List<Long> remaining = List.of(2L, 102L, 3L, 103L);
        when(content.quizByLesson(remaining)).thenReturn(Map.of(
                2L, lockedCopy.getRevisionSource(), 102L, lockedCopy,
                3L, editedCopy.getRevisionSource(), 103L, editedCopy));
        when(attempts.findSubmittedQuizIds(List.of(20L, 30L))).thenReturn(Set.of(20L));
        QuizQuestion added = new QuizQuestion();
        added.setId(40L);
        when(content.questionsByQuiz(List.of(30L, 130L))).thenReturn(Map.of(130L, List.of(added)));

        assertThat(diff.changedLessonIds(List.of(renamed, locked, edited))).containsExactlyInAnyOrder(1L, 3L);
        verify(content).keyPhraseViewsByLesson(remaining);
        verify(content).questionsByQuiz(List.of(30L, 130L));
    }

    private static Lesson revision(long id) {
        Lesson live = new Lesson();
        live.setId(id);
        Lesson copy = new Lesson();
        copy.setId(id + 100);
        copy.setRevisionOf(live);
        return copy;
    }

    private static Quiz quizCopy(Lesson revision, long id) {
        Quiz live = new Quiz();
        live.setId(id);
        live.setLesson(revision.getRevisionOf());
        Quiz copy = new Quiz();
        copy.setId(id + 100);
        copy.setLesson(revision);
        copy.setRevisionSource(live);
        return copy;
    }
}
