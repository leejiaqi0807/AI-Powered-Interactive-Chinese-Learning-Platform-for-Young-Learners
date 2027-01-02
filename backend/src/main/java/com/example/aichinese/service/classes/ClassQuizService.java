package com.example.aichinese.service.classes;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.dto.classes.QuizSubmissionAnswerRequest;
import com.example.aichinese.entity.Lesson;
import com.example.aichinese.entity.Quiz;
import com.example.aichinese.entity.QuizAttempt;
import com.example.aichinese.entity.QuizAttemptAnswer;
import com.example.aichinese.entity.QuizOption;
import com.example.aichinese.entity.QuizQuestion;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.RewardBadge;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.LessonRepository.StudentLesson;
import com.example.aichinese.repository.QuizAttemptAnswerRepository;
import com.example.aichinese.repository.QuizAttemptRepository;
import com.example.aichinese.repository.QuizOptionRepository;
import com.example.aichinese.repository.QuizQuestionRepository;
import com.example.aichinese.repository.QuizRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.QuizScoring;
import com.example.aichinese.service.RewardRules;
import com.example.aichinese.service.StudentLearningAccessService;
import com.example.aichinese.service.learn.HintPolicyService;
import com.example.aichinese.service.learn.XpService;
import com.example.aichinese.util.PaginationUtils;

import lombok.RequiredArgsConstructor;

/**
 * Class lesson quizzes keep saved answers on the server until the learner submits or discards the attempt.
 * Scoring is server-side and gives no XP.
 */
@Service
@RequiredArgsConstructor
@Transactional(isolation = Isolation.READ_COMMITTED)
public class ClassQuizService {

    private static final String QUIZ_NOT_FOUND = "Quiz was not found.";
    private static final String ATTEMPT_NOT_FOUND = "Quiz attempt was not found.";
    private static final String ALREADY_SUBMITTED = "This quiz attempt has already been submitted.";
    /** Another tab saved something else, or a revision of the quiz replaced questions together with their answers. */
    private static final String ATTEMPT_CHANGED = "This quiz or your saved answers changed. Reload to review them.";

    private final ClassMistakes classMistakes;
    private final ClassAccessService access;
    private final StudentLearningAccessService studentAccess;
    private final ClassContentSupport content;
    private final ClassProgressService progress;
    private final QuizRepository quizRepository;
    private final QuizQuestionRepository questionRepository;
    private final QuizAttemptRepository attemptRepository;
    private final QuizAttemptAnswerRepository answerRepository;
    private final QuizOptionRepository optionRepository;
    private final HintPolicyService hintPolicyService;
    private final XpService xpService;
    private final CoursePackageRepository classes;

    /** Results stay readable in a joined archive. Open attempts are never part of the history. */
    @Transactional(readOnly = true)
    public PageResponse<LessonResponses.AttemptSummary> history(SecurityUserDetails currentUser, Long quizId,
            int page, int size) {
        StudentProfile student = studentAccess.requireStudent(currentUser);
        Quiz quiz = quizRepository.findById(quizId).filter(ClassContentSupport::isLive)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, QUIZ_NOT_FOUND));
        access.requireStudentLesson(student, quiz.getLesson().getId());
        var scores = PaginationUtils.readPage(PaginationUtils.pageRequest(page, size),
                request -> attemptRepository.findSubmittedScores(student.getId(), quizId, request));
        return PageResponse.from(scores, row -> new LessonResponses.AttemptSummary(
                row.attemptId(), row.submittedAt(), QuizScoring.percentage(row.score(), row.maxScore())));
    }

    // During an attempt

    /** Resumes the open attempt, or starts one. */
    public LessonResponses.QuizSession start(SecurityUserDetails currentUser, Long quizId) {
        StudentProfile student = studentAccess.requireLockedStudent(currentUser);
        Quiz quiz = classes.lockForQuiz(quizId)
                .flatMap(ignored -> quizRepository.findById(quizId))
                .filter(ClassContentSupport::isLive)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, QUIZ_NOT_FOUND));
        StudentLesson found = access.requireOpenLesson(student, quiz.getLesson().getId());
        List<QuizQuestion> questions = content.questions(quizId);
        if (questions.isEmpty()) {
            throw new ResponseStatusException(BAD_REQUEST, "This quiz has no questions yet.");
        }
        QuizAttempt attempt = attemptRepository
                .findFirstByStudentIdAndQuizIdAndSubmittedFalseOrderByIdDesc(student.getId(), quizId)
                .orElseGet(() -> {
                    QuizAttempt created = new QuizAttempt();
                    created.setQuiz(quiz);
                    created.setStudent(student);
                    return attemptRepository.save(created);
                });
        return session(found, attempt, questions);
    }

    /**
     * Saves (or replaces) the answer to one question of the open attempt. A save repeated after its response was lost
     * still names the version before it; what is saved already is confirmed whatever version the page knew.
     */
    public LessonResponses.AnswerChange saveAnswer(
            SecurityUserDetails currentUser,
            Long attemptId,
            QuizSubmissionAnswerRequest request,
            Instant expectedUpdatedAt) {
        QuizAttempt attempt = requireOpenAttempt(lockAttempt(currentUser, attemptId));
        QuizQuestion question = requireQuestion(attempt, request.questionId(), expectedUpdatedAt);
        QuizAttemptAnswer answer = answerRepository.findByQuizAttemptAndQuestion(attempt, question).orElse(null);
        if (answer != null && savedAnswer(answer).equals(savedAnswer(request))) {
            return unchanged(attempt, savedAnswer(answer), expectedUpdatedAt);
        }
        requireCurrent(attempt, expectedUpdatedAt);
        List<QuizOption> options = question.getQuestionType().isOptionBased()
                ? optionRepository.findInDisplayOrder(List.of(question.getId())) : List.of();
        QuizOption selected = QuizScoring.validate(question, options, request);
        if (answer == null) {
            answer = new QuizAttemptAnswer();
            answer.setQuizAttempt(attempt);
            answer.setQuestion(question);
        }
        answer.setSelectedOption(selected);
        answer.setAnswerText(selected == null ? request.answerText() : selected.getOptionText());
        answerRepository.save(answer);
        return changed(attempt, savedAnswer(answer));
    }

    /** Removes the answer to one question; without one there is nothing left to do, as for a repeated save. */
    public LessonResponses.AnswerChange clearAnswer(SecurityUserDetails currentUser, Long attemptId, Long questionId,
            Instant expectedUpdatedAt) {
        QuizAttempt attempt = requireOpenAttempt(lockAttempt(currentUser, attemptId));
        QuizQuestion question = requireQuestion(attempt, questionId, expectedUpdatedAt);
        var answer = answerRepository.findByQuizAttemptAndQuestion(attempt, question);
        if (answer.isEmpty()) {
            return unchanged(attempt, null, expectedUpdatedAt);
        }
        requireCurrent(attempt, expectedUpdatedAt);
        answerRepository.delete(answer.get());
        return changed(attempt, null);
    }

    private static void requireCurrent(QuizAttempt attempt, Instant expectedUpdatedAt) {
        if (!attempt.isUnchangedSince(expectedUpdatedAt)) {
            throw new ResponseStatusException(CONFLICT, ATTEMPT_CHANGED);
        }
    }

    /** A matching answer alone cannot tell a stale tab whether other questions or answers have changed. */
    private LessonResponses.AnswerChange unchanged(QuizAttempt attempt, LessonResponses.SavedAnswer answer,
            Instant expectedUpdatedAt) {
        List<LessonResponses.SavedAnswer> replayState = null;
        if (!attempt.isUnchangedSince(expectedUpdatedAt)) {
            var answers = answersByQuestion(attempt);
            replayState = content.questions(attempt.getQuiz().getId()).stream().map(question -> {
                var saved = answers.get(question.getId());
                return saved == null ? new LessonResponses.SavedAnswer(question.getId(), null, null) : savedAnswer(saved);
            }).toList();
        }
        return new LessonResponses.AnswerChange(answer, attempt.getUpdatedAt(), replayState);
    }

    private LessonResponses.AnswerChange changed(QuizAttempt attempt, LessonResponses.SavedAnswer answer) {
        attempt.touch();
        attemptRepository.flush();
        return new LessonResponses.AnswerChange(answer, attempt.getUpdatedAt(), null);
    }

    /** Shows the hint of a question, in a quiz that allows hints. */
    @Transactional(readOnly = true)
    public LessonResponses.QuizHint hint(SecurityUserDetails currentUser, Long attemptId, Long questionId) {
        StudentProfile student = studentAccess.requireStudent(currentUser);
        QuizAttempt attempt = requireOpenAttempt(requireOwnAttempt(student, attemptId));
        if (!attempt.getQuiz().isHintsAllowed()) {
            throw new ResponseStatusException(BAD_REQUEST, "Hints are not available in this quiz.");
        }
        hintPolicyService.requireHintsOn(student);
        QuizQuestion question = requireQuestion(attempt, questionId, null);
        if (!hasHint(question)) {
            throw new ResponseStatusException(NOT_FOUND, "This question has no hint.");
        }
        return new LessonResponses.QuizHint(question.getHint());
    }

    /**
     * Scores and submits the attempt; submitting it again returns the same result. Read committed, one lesson step of
     * the student at a time.
     */
    public LessonResponses.QuizResult submit(SecurityUserDetails currentUser, Long attemptId,
            ClassRequests.QuizSubmission request) {
        QuizAttempt attempt = lockAttempt(currentUser, attemptId);
        if (attempt.isSubmitted()) {
            return submittedResult(attempt);
        }
        StudentLesson found = requireLiveQuiz(attempt);
        AttemptContent contents = attemptContent(attempt);
        if (request != null) {
            // Tabs share one open attempt. Compare under the same lock as saves, ignoring answer order.
            var expected = request.expectedAnswers().stream().map(ClassQuizService::savedAnswer).collect(Collectors.toSet());
            if (request.expectedAnswers().size() != contents.answers().size()
                    || !contents.answers().values().stream().map(ClassQuizService::savedAnswer).allMatch(expected::contains)) {
                throw new ResponseStatusException(CONFLICT, ATTEMPT_CHANGED);
            }
        }
        ClassProgressService.LessonState state = finish(attempt, contents);
        // Classes give no XP, but a lesson quiz of 80% or more still earns the Quiz Star badge.
        boolean quizStar = ClassProgressService.attemptPercent(attempt) >= RewardRules.QUIZ_STAR_PERCENT
                && xpService.awardBadge(attempt.getStudent(), RewardBadge.QUIZ_STAR);
        return result(attempt, found, state, contents, quizStar ? List.of(RewardBadge.QUIZ_STAR) : List.of());
    }

    /** Reread this exact attempt after a conflict, even if a different tab has submitted it. */
    @Transactional(readOnly = true)
    public LessonResponses.AttemptState state(SecurityUserDetails currentUser, Long attemptId) {
        QuizAttempt attempt = requireOwnAttempt(studentAccess.requireStudent(currentUser), attemptId);
        if (attempt.isSubmitted()) {
            return submittedResult(attempt);
        }
        StudentLesson found = requireLiveQuiz(attempt);
        return session(found, attempt, content.questions(attempt.getQuiz().getId()));
    }

    /** A submitted attempt with its review, for the result screen and an earlier attempt's page. */
    @Transactional(readOnly = true)
    public LessonResponses.QuizResult result(SecurityUserDetails currentUser, Long attemptId) {
        return submittedResult(requireOwnAttempt(studentAccess.requireStudent(currentUser), attemptId));
    }

    private LessonResponses.QuizResult submittedResult(QuizAttempt attempt) {
        Lesson lesson = attempt.getQuiz().getLesson();
        StudentLesson found = access.requireStudentLesson(attempt.getStudent(), lesson.getId());
        if (!attempt.isSubmitted()) {
            throw new ResponseStatusException(CONFLICT, "This quiz attempt has not been submitted yet.");
        }
        return result(attempt, found, progress.lessonState(attempt.getStudent(), lesson), attemptContent(attempt),
                List.of());
    }

    /**
     * Discards the learner's open attempt with its saved answers ("Leave quiz": the answers of this attempt are not
     * kept), so the next start begins a new attempt; submitted attempts and the best score stay. Missing or non-owned
     * attempt ids are ignored idempotently without probing whether another student owns that id.
     */
    public void discard(SecurityUserDetails currentUser, Long attemptId, Instant expectedUpdatedAt) {
        QuizAttempt attempt = findForWrite(currentUser, attemptId).orElse(null);
        if (attempt == null) {
            return;
        }
        requireOpenAttempt(attempt);
        requireCurrent(attempt, expectedUpdatedAt);
        answerRepository.deleteByQuizAttempt(attempt);
        answerRepository.flush();
        attemptRepository.delete(attempt);
    }

    private QuizAttempt requireOpenAttempt(QuizAttempt attempt) {
        if (attempt.isSubmitted()) {
            throw new ResponseStatusException(CONFLICT, ALREADY_SUBMITTED);
        }
        requireLiveQuiz(attempt);
        return attempt;
    }

    private StudentLesson requireLiveQuiz(QuizAttempt attempt) {
        if (!ClassContentSupport.isLive(attempt.getQuiz())) {
            throw new ResponseStatusException(NOT_FOUND, QUIZ_NOT_FOUND);
        }
        return access.requireOpenLesson(attempt.getStudent(), attempt.getQuiz().getLesson().getId());
    }

    /** An attempt of the signed-in student, so the attempt's student is the caller's student profile. */
    private QuizAttempt requireOwnAttempt(StudentProfile student, Long attemptId) {
        return attemptRepository.findByIdAndStudentId(attemptId, student.getId())
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, ATTEMPT_NOT_FOUND));
    }

    private Optional<QuizAttempt> findForWrite(SecurityUserDetails currentUser, Long attemptId) {
        Long studentId = studentAccess.requireLockedStudent(currentUser).getId();
        return classes.lockForAttempt(attemptId, studentId)
                .flatMap(ignored -> attemptRepository.findByIdAndStudentId(attemptId, studentId));
    }

    private QuizAttempt lockAttempt(SecurityUserDetails currentUser, Long attemptId) {
        return findForWrite(currentUser, attemptId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, ATTEMPT_NOT_FOUND));
    }

    private record AttemptContent(
            List<QuizQuestion> questions,
            Map<Long, List<QuizOption>> options,
            Map<Long, QuizAttemptAnswer> answers) {
    }

    private AttemptContent attemptContent(QuizAttempt attempt) {
        List<QuizQuestion> questions = content.questions(attempt.getQuiz().getId());
        return new AttemptContent(questions, optionRepository.findForQuestions(questions), answersByQuestion(attempt));
    }

    /**
     * Scores every question, submits the attempt and returns the lesson's state after it. Like the quiz page (its Submit
     * waits for "Answer N more"), an attempt is submitted with an answer to every question: a passing attempt is the
     * quiz's lesson step, so an empty one must not complete the lesson.
     */
    private ClassProgressService.LessonState finish(QuizAttempt attempt, AttemptContent contents) {
        if (contents.questions().isEmpty()
                || contents.questions().stream().anyMatch(question -> !contents.answers().containsKey(question.getId()))) {
            throw new ResponseStatusException(BAD_REQUEST, "Answer every question before you submit.");
        }
        long score = 0;
        long maxScore = 0;
        for (QuizQuestion question : contents.questions()) {
            maxScore += question.getPoints();
            QuizAttemptAnswer answer = contents.answers().get(question.getId());
            boolean correct = QuizScoring.isCorrect(question, contents.options().getOrDefault(question.getId(), List.of()),
                    answer.getSelectedOption() == null ? null : answer.getSelectedOption().getId(), answer.getAnswerText());
            answer.setCorrect(correct);
            if (correct) {
                score += question.getPoints();
            } else {
                classMistakes.record(attempt, question, contents.options().getOrDefault(question.getId(), List.of()), answer);
            }
        }
        attempt.setScore(score);
        attempt.setMaxScore(maxScore);
        attempt.setSubmitted(true);
        attempt.setCompletedAt(LocalDateTime.now());
        return progress.recordProgress(attempt.getStudent(), attempt.getQuiz().getLesson());
    }

    // Views

    private static LessonResponses.QuizIntro intro(StudentLesson found, Quiz quiz) {
        return new LessonResponses.QuizIntro(
                quiz.getId(),
                found.coursePackage().getId(),
                found.coursePackage().getTitle(),
                found.lesson().getId(),
                found.lesson().getTitle());
    }

    private LessonResponses.QuizSession session(StudentLesson found, QuizAttempt attempt, List<QuizQuestion> questions) {
        Quiz quiz = attempt.getQuiz();
        Map<Long, List<QuizOption>> options = optionRepository.findForQuestions(questions);
        List<LessonResponses.SavedAnswer> answers = answerRepository
                .findByQuizAttemptIdOrderByCreatedAtAscIdAsc(attempt.getId()).stream().map(ClassQuizService::savedAnswer).toList();
        Set<Long> answered = answers.stream().map(LessonResponses.SavedAnswer::questionId).collect(Collectors.toSet());
        // A question enters the published quiz when its revision is published, however long ago it was written.
        boolean revised = questions.stream().anyMatch(question ->
                !answered.contains(question.getId()) && question.getUpdatedAt().isAfter(attempt.getCreatedAt()));
        boolean hints = quiz.isHintsAllowed();
        return new LessonResponses.QuizSession(
                attempt.getId(),
                attempt.getUpdatedAt(),
                intro(found, quiz),
                questions.stream().map(question -> new LessonResponses.QuizQuestion(
                        question.getId(),
                        question.getQuestionType().name(),
                        question.getQuestionText(),
                        question.getAudioUrl(),
                        question.getImageUrl(),
                        hints && hasHint(question),
                        options.getOrDefault(question.getId(), List.of()).stream()
                                .map(option -> new LessonResponses.QuizOption(option.getId(), option.getOptionText()))
                                .toList()))
                        .toList(),
                answers,
                revised);
    }

    private LessonResponses.QuizResult result(
            QuizAttempt attempt,
            StudentLesson found,
            ClassProgressService.LessonState state,
            AttemptContent contents,
            List<RewardBadge> newBadges) {
        Quiz quiz = attempt.getQuiz();
        List<LessonResponses.ReviewedQuestion> reviewed = new ArrayList<>();
        int number = 1;
        int correctCount = 0;
        for (QuizQuestion question : contents.questions()) {
            QuizAttemptAnswer answer = contents.answers().get(question.getId());
            boolean correct = answer != null && answer.isCorrect();
            if (correct) {
                correctCount++;
            }
            reviewed.add(new LessonResponses.ReviewedQuestion(
                    question.getId(),
                    number++,
                    question.getQuestionText(),
                    question.getAudioUrl(),
                    question.getImageUrl(),
                    answer == null ? null : answer.getAnswerText(),
                    correctAnswer(question, contents.options().getOrDefault(question.getId(), List.of())),
                    correct,
                    question.getExplanation(),
                    // The feedback of the answer the learner picked, on a wrong pick ("That's 面").
                    correct || answer == null || answer.getSelectedOption() == null
                            ? null
                            : answer.getSelectedOption().getFeedback()));
        }
        // Equal percentages can come from different numbers of correct answers on a weighted quiz.
        // Follow the same newest-on-tie attempt as the lesson card.
        int percent = ClassProgressService.attemptPercent(attempt);
        var history = progress.quizHistory(attempt.getStudent(), state.quiz());
        int bestPercent = percent;
        int bestCorrect = correctCount;
        int bestTotal = contents.questions().size();
        if (history.bestAttemptId() != null && !history.bestAttemptId().equals(attempt.getId())) {
            bestPercent = history.bestPercent();
            var counts = answerRepository.countAnswers(history.bestAttemptId());
            bestCorrect = counts.getCorrect();
            bestTotal = counts.getTotal();
        }
        return new LessonResponses.QuizResult(
                attempt.getId(),
                intro(found, quiz),
                attempt.getCompletedAt(),
                percent,
                bestPercent,
                bestCorrect,
                bestTotal,
                correctCount,
                contents.questions().size() - correctCount,
                reviewed,
                state.status(),
                state.activities().size() - state.activitiesDone(),
                newBadges);
    }

    private static boolean hasHint(QuizQuestion question) {
        return question.getHint() != null && !question.getHint().isBlank();
    }

    private static String correctAnswer(QuizQuestion question, List<QuizOption> options) {
        if (question.getQuestionType().isOptionBased()) {
            QuizOption correct = QuizScoring.correctOption(options);
            return correct == null ? null : correct.getOptionText();
        }
        return question.getCorrectAnswerText();
    }

    /** A question the page knows and the quiz does not was replaced by a revision, which the page's old version tells. */
    private QuizQuestion requireQuestion(QuizAttempt attempt, Long questionId, Instant expectedUpdatedAt) {
        return questionRepository.findByIdAndQuizId(questionId, attempt.getQuiz().getId()).orElseThrow(() -> {
            requireCurrent(attempt, expectedUpdatedAt);
            return new ResponseStatusException(BAD_REQUEST, "Question does not belong to this quiz.");
        });
    }

    private Map<Long, QuizAttemptAnswer> answersByQuestion(QuizAttempt attempt) {
        return answerRepository.findByQuizAttemptIdOrderByCreatedAtAscIdAsc(attempt.getId()).stream()
                .collect(Collectors.toMap(answer -> answer.getQuestion().getId(), answer -> answer));
    }

    private static LessonResponses.SavedAnswer savedAnswer(QuizAttemptAnswer answer) {
        return new LessonResponses.SavedAnswer(
                answer.getQuestion().getId(),
                answer.getSelectedOption() == null ? null : answer.getSelectedOption().getId(),
                answer.getSelectedOption() == null ? answer.getAnswerText() : null);
    }

    private static LessonResponses.SavedAnswer savedAnswer(QuizSubmissionAnswerRequest answer) {
        return new LessonResponses.SavedAnswer(answer.questionId(), answer.optionId(), answer.answerText());
    }
}
