package com.example.aichinese.learn;

import static com.example.aichinese.support.ConcurrentTransactions.withPausedOperation;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.AutowireCapableBeanFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.dto.learn.LevelCheckNextRequest;
import com.example.aichinese.entity.LevelCheckOption;
import com.example.aichinese.entity.LevelCheckQuestion;
import com.example.aichinese.entity.enums.LevelCheckDifficulty;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.LevelCheckQuestionRepository;
import com.example.aichinese.service.learn.LevelCheckService;
import com.example.aichinese.support.ApiIntegrationTest;
import com.fasterxml.jackson.databind.JsonNode;

/** The adaptive level check the student setup calls, including retry-safe question statistics. */
class LevelCheckIntegrationTests extends ApiIntegrationTest {

    private static final String NEXT = "/api/v1/students/level-check/next";

    @Autowired
    private LevelCheckQuestionRepository questionRepository;

    @Autowired
    private AutowireCapableBeanFactory beanFactory;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Test
    void theFirstQuestionStartsAtTheChosenLevelWithoutItsAnswer() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-start"));
        JsonNode first = api.data(mockMvc.perform(api.jsonPost(NEXT, token, Map.of("answers", List.of())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.feedback").doesNotExist())
                .andExpect(jsonPath("$.data.done").value(false))
                .andExpect(jsonPath("$.data.answeredCount").value(0))
                .andExpect(jsonPath("$.data.maxQuestions").value(8))
                .andExpect(jsonPath("$.data.next.skill").value("VOCABULARY"))
                .andReturn());
        assertThat(first.toString()).doesNotContain("correct").doesNotContain("explanation");
        assertThat(levelOf(first)).isEqualTo(LevelCheckLevel.BEGINNER_1);

        JsonNode harder = api.levelCheckNext(token, "BEGINNER_2", List.of(), null);
        assertThat(levelOf(harder)).isEqualTo(LevelCheckLevel.BEGINNER_2);
    }

    @Test
    @Transactional
    void theBankOnlyLoadsTheFirstUnusedQuestionAtEachSkillAndTierPlusThePendingQuestion() {
        jdbc.update("update level_check_questions set answered_count = 0, correct_count = 0");
        List<Long> earliest = jdbc.queryForList("""
                select min(id) from level_check_questions where publish_status = 'PUBLISHED'
                group by skill, difficulty, mandarin_level
                """, Long.class);
        long duplicate = jdbc.queryForObject("""
                select max(id) from level_check_questions where publish_status = 'PUBLISHED'
                group by skill, difficulty, mandarin_level having count(*) > 1 limit 1
                """, Long.class);
        assertThat(questionRepository.findCandidatesAndIssued(Set.of(), null))
                .extracting(LevelCheckQuestion::getId).containsExactlyInAnyOrderElementsOf(earliest);
        Long graded = earliest.getFirst();
        var remaining = jdbc.queryForList("""
                select min(id) from level_check_questions where publish_status = 'PUBLISHED' and id not in (?, ?)
                group by skill, difficulty, mandarin_level
                """, Long.class, graded, duplicate);
        remaining.add(duplicate);
        assertThat(questionRepository.findCandidatesAndIssued(Set.of(duplicate, graded), duplicate))
                .extracting(LevelCheckQuestion::getId).containsExactlyInAnyOrderElementsOf(remaining);

        // Once the older questions have been answered, the newer one of the same skill and tier gets its turn.
        jdbc.update("update level_check_questions set answered_count = 1 where id <> ?", duplicate);
        assertThat(questionRepository.findCandidatesAndIssued(Set.of(), null))
                .hasSameSizeAs(earliest).extracting(LevelCheckQuestion::getId).contains(duplicate);
    }

    /** "Audio didn't load": passing over the question is no evidence, while "I don't know yet" is. */
    @Test
    void aListeningQuestionWhoseAudioDidNotPlayIsNotCounted() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-unheard"));
        List<Map<String, Object>> answers = new ArrayList<>();
        JsonNode step = next(token, answers, null);
        Long unheard = null;
        while (!step.required("done").asBoolean()) {
            JsonNode question = step.path("next");
            long id = question.path("id").asLong();
            Map<String, Object> answer = levelCheckAnswer(id, null);
            if ("LISTENING".equals(question.path("skill").asText())) {
                unheard = id;
                answer.put("audioFailed", true);
                int before = answeredCount(id);
                answers.add(answer);
                step = next(token, answers, step.path("runToken").asText());
                assertThat(step.path("feedback").path("skipped").asBoolean()).isTrue();
                assertThat(answeredCount(id)).as("left out of the question's statistics").isEqualTo(before);
                continue;
            }
            if (answers.isEmpty()) {
                // The flag belongs to a question asked by ear only.
                var claimed = new HashMap<>(answer);
                claimed.put("audioFailed", true);
                mockMvc.perform(api.jsonPost("/api/v1/students/level-check/next", token, Map.of(
                                "startLevel", "BEGINNER_1", "answers", List.of(claimed),
                                "runToken", step.path("runToken").asText())))
                        .andExpect(status().isBadRequest());
            }
            answer.put("optionId", rightLevelCheckOption(id));
            answers.add(answer);
            step = next(token, answers, step.path("runToken").asText());
        }
        assertThat(unheard).isNotNull();
        // Listening is neither known nor new, and the level is the one of a run without a miss.
        assertThat(step.path("result").path("level").asText()).isEqualTo("INTERMEDIATE");
        assertThat(step.path("result").path("newSkills").size()).isZero();
    }

    private int answeredCount(long questionId) {
        return jdbc.queryForObject("select answered_count from level_check_questions where id = ?", Integer.class, questionId);
    }

    @Test
    void theCheckAsksOneQuestionPerSkillInOrderUpToEight() throws Exception {
        // Alternating "don't know" and right answers never makes the level clear early: every skill gets its question.
        String token = api.registerStudent(uniqueEmail("check-skills"));
        List<Map<String, Object>> answers = new ArrayList<>();
        List<String> skills = new ArrayList<>();
        JsonNode step = next(token, answers, null);
        while (!step.required("done").asBoolean()) {
            assertThat(answers.size()).isLessThan(8);
            skills.add(step.path("next").path("skill").asText());
            long questionId = step.path("next").path("id").asLong();
            answers.add(levelCheckAnswer(questionId, skills.size() % 2 == 1 ? null : rightLevelCheckOption(questionId)));
            step = next(token, answers, step.path("runToken").asText());
        }
        assertThat(skills).containsExactly(
                "VOCABULARY", "LISTENING", "CHARACTERS", "NUMBERS", "PINYIN", "GRAMMAR", "SENTENCES", "IDIOMS");
        assertThat(step.path("answeredCount").asInt()).isEqualTo(8);
    }

    @Test
    void aPerfectRunProbesTwoSkillsInEachBandAndReachesHskFour() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-right"));
        List<Map<String, Object>> answers = new ArrayList<>();
        List<LevelCheckLevel> askedLevels = new ArrayList<>();
        JsonNode step = next(token, answers, null);
        while (!step.required("done").asBoolean()) {
            assertThat(answers.size()).isLessThan(8);
            long questionId = step.path("next").path("id").asLong();
            askedLevels.add(levelOf(step));
            answers.add(levelCheckAnswer(questionId, rightLevelCheckOption(questionId)));
            step = next(token, answers, step.path("runToken").asText());
            assertThat(step.path("feedback").path("correct").asBoolean()).isTrue();
        }
        assertThat(askedLevels).containsExactly(LevelCheckLevel.BEGINNER_1, LevelCheckLevel.BEGINNER_1,
                LevelCheckLevel.BEGINNER_2, LevelCheckLevel.BEGINNER_2, LevelCheckLevel.ELEMENTARY,
                LevelCheckLevel.ELEMENTARY, LevelCheckLevel.INTERMEDIATE, LevelCheckLevel.INTERMEDIATE);
        assertThat(step.path("result").path("level").asText()).isEqualTo("INTERMEDIATE");
        assertThat(step.path("result").path("newSkills").size()).isZero();
        assertThat(step.path("next").isNull()).isTrue();
    }

    @Test
    void notKnowingStopsEarlyAsNewToMandarin() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-new"));
        List<Map<String, Object>> answers = new ArrayList<>();
        JsonNode step = next(token, answers, null);
        for (int count = 0; count < 3; count++) {
            answers.add(levelCheckAnswer(step.path("next").path("id").asLong(), null));
            step = next(token, answers, step.path("runToken").asText());
            assertThat(step.path("feedback").path("skipped").asBoolean()).isTrue();
            assertThat(step.path("feedback").path("correctAnswer").asText()).isNotBlank();
        }
        assertThat(step.required("done").asBoolean()).isTrue();
        assertThat(step.path("result").path("level").asText()).isEqualTo("NEW_TO_MANDARIN");
    }

    @Test
    void aRetriedLevelCheckStepCountsOnceAcrossServiceInstances() throws Exception {
        String email = uniqueEmail("check-statistics-retry");
        String token = api.registerStudent(email);
        JsonNode first = next(token, List.of(), null);
        long id = first.path("next").path("id").asLong();
        long option = rightLevelCheckOption(id);
        String runToken = first.path("runToken").asText();
        LevelCheckQuestion before = questionRepository.findById(id).orElseThrow();

        next(token, List.of(levelCheckAnswer(id, option)), runToken);
        var retry = new LevelCheckNextRequest(null, List.of(new LevelCheckNextRequest.Answer(id, option)), runToken);
        LevelCheckService secondInstance = beanFactory.createBean(LevelCheckService.class);
        assertThat(secondInstance.next(principalFor(email), retry).feedback().correct()).isTrue();

        LevelCheckQuestion after = questionRepository.findById(id).orElseThrow();
        assertThat(after.getAnsweredCount()).isEqualTo(before.getAnsweredCount() + 1);
        assertThat(after.getCorrectCount()).isEqualTo(before.getCorrectCount() + 1);
    }

    @Test
    void aConcurrentRetryCountsTheStepWhenTheFirstTransactionRollsBack() throws Exception {
        String email = uniqueEmail("check-statistics-rollback");
        JsonNode first = next(api.registerStudent(email), List.of(), null);
        long id = first.path("next").path("id").asLong();
        var answer = new LevelCheckNextRequest.Answer(id, rightLevelCheckOption(id));
        var request = new LevelCheckNextRequest(null, List.of(answer), first.path("runToken").asText());
        var principal = principalFor(email);
        LevelCheckService service = beanFactory.createBean(LevelCheckService.class);
        LevelCheckService retry = beanFactory.createBean(LevelCheckService.class);
        LevelCheckQuestion before = questionRepository.findById(id).orElseThrow();

        var response = withRowLock(jdbc, "level_check_run_counts",
                startRetry -> new TransactionTemplate(transactionManager).executeWithoutResult(transaction -> {
                    service.next(principal, request);
                    startRetry.run();
                    transaction.setRollbackOnly();
                }), () -> retry.next(principal, request));

        assertThat(response.feedback().correct()).isTrue();
        LevelCheckQuestion after = questionRepository.findById(id).orElseThrow();
        assertThat(after.getAnsweredCount()).isEqualTo(before.getAnsweredCount() + 1);
        assertThat(after.getCorrectCount()).isEqualTo(before.getCorrectCount() + 1);
    }

    @Test
    void startingACheckPrunesOnlyExpiredStatisticsReceipts() throws Exception {
        String expired = UUID.randomUUID().toString();
        String current = UUID.randomUUID().toString();
        jdbc.update("""
                insert into level_check_run_counts (run_id, counted_through, last_seen_at)
                values (?, 1, utc_timestamp(6) - interval 26 hour), (?, 1, utc_timestamp(6) - interval 23 hour)
                """, expired, current);
        next(api.registerStudent(uniqueEmail("check-statistics-expiry")), List.of(), null);
        assertThat(jdbc.queryForList("""
                select run_id from level_check_run_counts where run_id in (?, ?)
                """, String.class, expired, current)).containsExactly(current);
    }

    @Test
    void aWrongAnswerExplainsWhyAndCountsInTheStatistics() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-wrong"));
        JsonNode first = next(token, List.of(), null);
        long questionId = first.path("next").path("id").asLong();
        String runToken = first.path("runToken").asText();
        LevelCheckQuestion before = questionRepository.findById(questionId).orElseThrow();
        LevelCheckOption wrong = wrongLevelCheckOption(questionId);
        JsonNode step = next(token, List.of(levelCheckAnswer(questionId, wrong.getId())), runToken);
        assertThat(step.required("feedback").required("correct").asBoolean(true)).isFalse();
        assertThat(step.path("feedback").path("explanation").asText()).isEqualTo(wrong.getExplanation());
        LevelCheckQuestion after = questionRepository.findById(questionId).orElseThrow();
        assertThat(after.getAnsweredCount()).isEqualTo(before.getAnsweredCount() + 1);
        assertThat(after.getCorrectCount()).isEqualTo(before.getCorrectCount());

        // Replaying the same step with the same run token does not double-count statistics.
        next(token, List.of(levelCheckAnswer(questionId, wrong.getId())), runToken);
        LevelCheckQuestion replayed = questionRepository.findById(questionId).orElseThrow();
        assertThat(replayed.getAnsweredCount()).isEqualTo(after.getAnsweredCount());

        mockMvc.perform(api.jsonPost(NEXT, token,
                        Map.of("answers", List.of(levelCheckAnswer(987_654L, null)), "runToken", runToken)))
                .andExpect(status().isBadRequest());
    }

    @Test
    @Transactional
    void reclassifyingAnAnsweredQuestionDoesNotHideTheNextCandidateInItsNewTier() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-reclassified-candidate"));
        jdbc.update("""
                update level_check_questions set publish_status = 'DRAFT'
                where skill = 'VOCABULARY' and difficulty <> 'EASY'
                """);
        JsonNode first = next(token, List.of(), null);
        long vocabulary = first.required("next").required("id").asLong();
        var answers = new ArrayList<Map<String, Object>>();
        answers.add(levelCheckAnswer(vocabulary, null));
        JsonNode second = next(token, answers, first.required("runToken").asText());
        long listening = second.required("next").required("id").asLong();

        // Move the oldest question into the only tier left for the third skill.
        jdbc.update("""
                update level_check_questions set publish_status = 'DRAFT'
                where skill = 'CHARACTERS' and (mandarin_level <> 'BEGINNER_1' or difficulty <> 'EASY')
                """);
        jdbc.update("update level_check_questions set skill = 'CHARACTERS' where id = ?", vocabulary);
        answers.add(levelCheckAnswer(listening, null));
        JsonNode third = next(token, answers, second.required("runToken").asText());
        assertThat(third.required("next").required("skill").asText()).isEqualTo("CHARACTERS");
        assertThat(third.required("next").required("id").asLong()).isNotEqualTo(vocabulary);
        assertThat(third.required("maxQuestions").asInt()).isEqualTo(8);
    }

    @Test
    @Transactional
    void anOptionOfAnotherQuestionIsGradedWrongEvenWithTheRightLabel() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-foreign-option"));
        JsonNode first = next(token, List.of(), null);
        long questionId = first.required("next").required("id").asLong();
        LevelCheckOption right = levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(questionId).stream()
                .filter(LevelCheckOption::isCorrect).findFirst().orElseThrow();

        long otherId = questionRepository.findCandidatesAndIssued(Set.of(), null).stream()
                .map(LevelCheckQuestion::getId).filter(id -> id != questionId).findFirst().orElseThrow();
        LevelCheckOption foreign = levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(otherId).getFirst();
        foreign.setOptionText(right.getOptionText());
        String runToken = first.required("runToken").asText();
        JsonNode feedback = next(token, List.of(levelCheckAnswer(questionId, foreign.getId())), runToken)
                .path("feedback");
        assertThat(feedback.required("correct").asBoolean(true)).isFalse();
        assertThat(feedback.required("skipped").asBoolean(true)).isFalse();
    }

    @Test
    void aRewrittenQuestionOnScreenRequiresRestartBeforeCountingTheAnswer() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-edit"));
        JsonNode step = next(token, List.of(), null);
        long id = step.path("next").path("id").asLong();
        var question = questionRepository.findById(id).orElseThrow();
        String update = "update level_check_questions set prompt = ? where id = ?";
        jdbc.update(update, "Choose the matching phrase instead.", id);
        try {
            mockMvc.perform(api.jsonPost(NEXT, token, Map.of("answers", List.of(levelCheckAnswer(id, null)),
                            "runToken", step.required("runToken").asText())))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Start the level check again."));
            assertThat(questionRepository.findById(id).orElseThrow().getAnsweredCount())
                    .isEqualTo(question.getAnsweredCount());
        } finally {
            jdbc.update(update, question.getPrompt(), id);
        }
    }

    @Test
    void aShrinkingBankGivesFeedbackButCannotIssueAPartialResult() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-withdraw"));
        var step = next(token, List.of(), null);
        long id = step.path("next").required("id").asLong();
        var answers = List.of(levelCheckAnswer(id, rightLevelCheckOption(id)));
        try (var ignored = hidePublishedQuestions(null)) {
            var last = next(token, answers, step.required("runToken").asText());
            assertThat(last.required("done").asBoolean()).isTrue();
            assertThat(last.required("feedback").required("correct").asBoolean()).isTrue();
            assertThat(last.hasNonNull("result")).isFalse();
            assertThat(last.hasNonNull("runToken")).isFalse();
        }
    }

    @Test
    void twoSkillsCannotProvideAPlacementEvenWhenThereAreManyQuestions() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-sparse"));
        try (var a = hidePublishedQuestions(LevelCheckSkill.CHARACTERS);
                var b = hidePublishedQuestions(LevelCheckSkill.NUMBERS);
                var c = hidePublishedQuestions(LevelCheckSkill.PINYIN);
                var d = hidePublishedQuestions(LevelCheckSkill.GRAMMAR);
                var e = hidePublishedQuestions(LevelCheckSkill.SENTENCES);
                var f = hidePublishedQuestions(LevelCheckSkill.IDIOMS)) {
            JsonNode step = next(token, List.of(), null);
            assertThat(step.required("done").asBoolean()).isTrue();
            assertThat(step.hasNonNull("result")).isFalse();
            assertThat(step.hasNonNull("next")).isFalse();
            assertThat(step.hasNonNull("runToken")).isFalse();
        }
    }

    @Test
    void aRightAnswerCountsInBothStatistics() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-counted"));
        JsonNode first = next(token, List.of(), null);
        long questionId = first.path("next").path("id").asLong();
        String runToken = first.path("runToken").asText();
        LevelCheckQuestion before = questionRepository.findById(questionId).orElseThrow();

        Map<String, Object> right = levelCheckAnswer(questionId, rightLevelCheckOption(questionId));
        LevelCheckQuestion sameSkill = questionRepository.findCandidatesAndIssued(Set.of(), null).stream()
                .filter(question -> question.getSkill() == before.getSkill() && !question.getId().equals(questionId))
                .findFirst().orElseThrow();
        mockMvc.perform(api.jsonPost(NEXT, token, Map.of("answers", List.of(right, right), "runToken", runToken)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Answer each level-check skill only once."));
        mockMvc.perform(api.jsonPost(NEXT, token, Map.of("answers", List.of(right,
                        levelCheckAnswer(sameSkill.getId(), rightLevelCheckOption(sameSkill.getId()))), "runToken", runToken)))
                .andExpect(status().isBadRequest());
        LevelCheckQuestion unchanged = questionRepository.findById(sameSkill.getId()).orElseThrow();
        assertThat(unchanged.getAnsweredCount()).isEqualTo(sameSkill.getAnsweredCount());
        assertThat(unchanged.getCorrectCount()).isEqualTo(sameSkill.getCorrectCount());
        next(token, List.of(right), runToken);

        LevelCheckQuestion after = questionRepository.findById(questionId).orElseThrow();
        assertThat(after.getAnsweredCount()).isEqualTo(before.getAnsweredCount() + 1);
        assertThat(after.getCorrectCount()).isEqualTo(before.getCorrectCount() + 1);
    }

    @Test
    void draftQuestionsTamperedAnswersAndOtherStudentsTokensAreRejected() throws Exception {
        String firstStudent = api.registerStudent(uniqueEmail("check-owner"));
        String otherStudent = api.registerStudent(uniqueEmail("check-other"));

        LevelCheckQuestion draft = new LevelCheckQuestion();
        draft.setPrompt("Draft secret prompt");
        draft.setMandarinLevel(LevelCheckLevel.BEGINNER_2);
        draft.setDifficulty(LevelCheckDifficulty.HARD);
        draft.setSkill(LevelCheckSkill.VOCABULARY);
        draft.setPublishStatus(PublishStatus.DRAFT);
        Long draftId = questionRepository.save(draft).getId();
        try {
            JsonNode step0 = next(firstStudent, List.of(), null);
            String token0 = step0.path("runToken").asText();
            long q1 = step0.path("next").path("id").asLong();

            // Probing a DRAFT question never reveals it or increments its counts.
            mockMvc.perform(api.jsonPost(NEXT, firstStudent,
                            Map.of("answers", List.of(levelCheckAnswer(draftId, null)), "runToken", token0)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("This question is not part of the level check."));
            assertThat(questionRepository.findById(draftId).orElseThrow().getAnsweredCount()).isZero();

            // Missing runToken is rejected.
            mockMvc.perform(api.jsonPost(NEXT, firstStudent,
                            Map.of("answers", List.of(levelCheckAnswer(q1, null)))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Start the level check again."));

            // Another student cannot use firstStudent's signed runToken.
            mockMvc.perform(api.jsonPost(NEXT, otherStudent,
                            Map.of("answers", List.of(levelCheckAnswer(q1, null)), "runToken", token0)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("Start the level check again."));

            // Answering q1 wrong, then trying to retroactively change q1 to right on step 2 is rejected.
            JsonNode step1 = next(firstStudent, List.of(levelCheckAnswer(q1, null)), token0);
            long q2 = step1.path("next").path("id").asLong();
            String token1 = step1.path("runToken").asText();
            mockMvc.perform(api.jsonPost(NEXT, firstStudent, Map.of(
                            "answers", List.of(
                                    levelCheckAnswer(q1, rightLevelCheckOption(q1)),
                                    levelCheckAnswer(q2, null)),
                            "runToken", token1)))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("This question is not part of the level check."));
        } finally {
            questionRepository.deleteById(draftId);
        }
    }

    @Test
    void editingAQuestionKeepsAnAnswerCountedAfterItWasLoaded() throws Exception {
        LevelCheckQuestion question = new LevelCheckQuestion();
        question.setPrompt("What does 你好 mean?");
        question.setMandarinLevel(LevelCheckLevel.BEGINNER_1);
        question.setDifficulty(LevelCheckDifficulty.EASY);
        question.setSkill(LevelCheckSkill.VOCABULARY);
        Long id = questionRepository.save(question).getId();
        try {
            TransactionTemplate transaction = new TransactionTemplate(transactionManager);
            withPausedOperation(pause -> transaction.executeWithoutResult(status -> {
                LevelCheckQuestion editing = questionRepository.findById(id).orElseThrow();
                pause.run();
                editing.setPrompt("Choose the meaning of 你好.");
            }), () -> transaction.executeWithoutResult(status -> questionRepository.countAnswer(id, 1)));

            LevelCheckQuestion edited = questionRepository.findById(id).orElseThrow();
            assertThat(edited.getPrompt()).isEqualTo("Choose the meaning of 你好.");
            assertThat(edited.getAnsweredCount()).isEqualTo(1);
            assertThat(edited.getCorrectCount()).isEqualTo(1);
        } finally {
            questionRepository.deleteById(id);
        }
    }

    @Test
    void stillGradesAnAnswerIfItsQuestionWasUnpublishedDuringTheCheck() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-unpublished"));
        JsonNode first = next(token, List.of(), null);
        long questionId = first.path("next").path("id").asLong();
        String runToken = first.path("runToken").asText();
        LevelCheckQuestion question = questionRepository.findById(questionId).orElseThrow();
        try (var ignored = hidePublishedQuestions(question.getSkill())) {
            assertThat(next(token, List.of(), null).path("maxQuestions").asInt()).isEqualTo(first.path("maxQuestions").asInt() - 1);
            JsonNode step = next(token, List.of(levelCheckAnswer(questionId, rightLevelCheckOption(questionId))), runToken);
            assertThat(step.path("feedback").path("correct").asBoolean()).isTrue();
            assertThat(step.path("maxQuestions").asInt()).isEqualTo(first.path("maxQuestions").asInt());
            assertThat(step.path("next").path("id").asLong()).isPositive().isNotEqualTo(questionId);
        }
    }

    @Test
    void concurrentSkillReclassificationDoesNotStrandSignedRunOrOverlapSkills() throws Exception {
        String token = api.registerStudent(uniqueEmail("check-reclassify"));
        List<Map<String, Object>> answers = new ArrayList<>();
        JsonNode step0 = next(token, answers, null);
        long q1 = step0.path("next").path("id").asLong();
        answers.add(levelCheckAnswer(q1, rightLevelCheckOption(q1)));
        JsonNode step1 = next(token, answers, step0.path("runToken").asText());
        long q2 = step1.path("next").path("id").asLong();
        LevelCheckSkill originalSkill = questionRepository.findById(q1).orElseThrow().getSkill();
        LevelCheckSkill q2Skill = questionRepository.findById(q2).orElseThrow().getSkill();
        jdbc.update("update level_check_questions set skill = ? where id = ?", q2Skill.name(), q1);
        try {
            answers.add(levelCheckAnswer(q2, null));
            JsonNode step2 = next(token, answers, step1.path("runToken").asText());
            assertThat(step2.path("answeredCount").asInt()).isEqualTo(2);
            while (!step2.required("done").asBoolean()) {
                assertThat(answers.size()).isLessThan(8);
                long nextId = step2.path("next").path("id").asLong();
                answers.add(levelCheckAnswer(nextId, null));
                step2 = next(token, answers, step2.path("runToken").asText());
            }
            List<String> newSkills = new ArrayList<>();
            step2.path("result").path("newSkills").forEach(node -> newSkills.add(node.asText()));
            // The first, correct answer still covers its original skill. The second was missed.
            assertThat(newSkills).contains(q2Skill.name()).doesNotContain(originalSkill.name());
            assertThat(answers).hasSize(8);
        } finally {
            jdbc.update("update level_check_questions set skill = ? where id = ?", originalSkill.name(), q1);
        }
    }

    @Test
    void mixedBeginner2TrajectoryDoesNotStopEarlyBeforePlacementIsGuaranteed() throws Exception {
        // A shaky start must not end the check before later skills establish the band.
        String token = api.registerStudent(uniqueEmail("check-b2-mixed"));
        List<Map<String, Object>> answers = new ArrayList<>();
        JsonNode step = api.levelCheckNext(token, "BEGINNER_2", answers, null);
        boolean[] rightPattern = { false, true, false, true, true, true, true, true };
        for (int index = 0; index < rightPattern.length; index++) {
            long questionId = step.path("next").path("id").asLong();
            Long optionId = rightPattern[index] ? rightLevelCheckOption(questionId) : wrongLevelCheckOption(questionId).getId();
            answers.add(levelCheckAnswer(questionId, optionId));
            step = api.levelCheckNext(token, "BEGINNER_2", answers, step.path("runToken").asText());
            if (index < rightPattern.length - 1) {
                assertThat(step.required("done").asBoolean()).as("question %d must not stop early", index + 1).isFalse();
            }
        }
        assertThat(step.required("done").asBoolean()).isTrue();
        assertThat(step.path("answeredCount").asInt()).isEqualTo(8);
        assertThat(step.path("result").path("level").asText()).isEqualTo("BEGINNER_2");
    }

    private JsonNode next(String token, List<Map<String, Object>> answers, String runToken) throws Exception {
        return api.levelCheckNext(token, null, answers, runToken);
    }

    private LevelCheckOption wrongLevelCheckOption(long questionId) {
        return levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(questionId).stream()
                .filter(option -> !option.isCorrect())
                .findFirst()
                .orElseThrow();
    }

    private LevelCheckLevel levelOf(JsonNode step) {
        return questionRepository.findById(step.path("next").path("id").asLong()).orElseThrow().getMandarinLevel();
    }
}
