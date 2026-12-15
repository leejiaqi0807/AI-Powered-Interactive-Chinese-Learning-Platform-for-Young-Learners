package com.example.aichinese.service.classes;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Set;

import org.junit.jupiter.api.Test;

import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.repository.QuizAttemptRepository;
import com.example.aichinese.repository.QuizOptionRepository;

class LessonRevisionDiffTests {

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
        when(content.quizzesByLesson(remaining)).thenReturn(Map.of(
                2L, List.of(lockedCopy.getRevisionSource()), 102L, List.of(lockedCopy),
                3L, List.of(editedCopy.getRevisionSource()), 103L, List.of(editedCopy)));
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
