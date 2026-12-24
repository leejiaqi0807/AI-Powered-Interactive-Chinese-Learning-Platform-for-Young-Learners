-- Another word can fit the gap as well as the one asked for, so the questions of the built-in classes say where it comes
-- from. Only a sentence that is a key phrase of the question's own lesson gets the words.
UPDATE quiz_questions question
JOIN quizzes quiz ON quiz.id = question.quiz_id
SET question.question_text = CONCAT('Complete this key phrase from the lesson. ', question.question_text)
WHERE question.question_type = 'FILL_BLANK'
  AND question.question_text LIKE 'Type the missing Chinese characters. %'
  AND EXISTS (
    SELECT 1 FROM lesson_key_phrases phrase
    WHERE phrase.lesson_id = quiz.lesson_id
      AND LOCATE(REPLACE(phrase.chinese, question.correct_answer_text, '___'), question.question_text) > 0);
