package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.fasterxml.jackson.databind.JsonNode;

import com.example.aichinese.entity.enums.RewardBadge;
import com.example.aichinese.repository.BadgeRepository;
import com.example.aichinese.repository.DailyStreakRepository;
import com.example.aichinese.support.ApiIntegrationTest;

/**
 * Classes earn no XP and do not touch the streak; a high class quiz score still earns Quiz Star from the seeded
 * catalogue, once. The sidebar reads the reward summary and the time left in the platform day together.
 */
class RewardBadgeIntegrationTests extends ApiIntegrationTest {

    private static final String REWARDS = "/api/v1/students/rewards";

    @Autowired
    private DailyStreakRepository dailyStreakRepository;

    @Autowired
    private BadgeRepository badgeRepository;

    @Test
    void classQuizEarnsQuizStarButNoXpOrStreak() throws Exception {
        long catalogueSize = badgeRepository.count();
        Long quizId = api.publishedClass(api.adminToken(), "Reward class").quizId();
        String email = uniqueEmail("reward-student");
        String studentToken = api.registerStudent(email);

        JsonNode first = api.submitQuiz(studentToken, quizId, true, "hǎo");
        assertThat(first.path("newBadges")).extracting(JsonNode::asText).containsExactly(RewardBadge.QUIZ_STAR.name());
        // Reading the result again, or doing as well again, earns nothing new.
        String result = "/api/v1/students/classes/quiz-attempts/" + first.path("attemptId").asLong();
        mockMvc.perform(api.authGet(result, studentToken)).andExpect(jsonPath("$.data.newBadges").isEmpty());
        assertThat(api.submitQuiz(studentToken, quizId, true, "hǎo").path("newBadges")).isEmpty();

        mockMvc.perform(api.authGet(REWARDS, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalPoints").value(0))
                .andExpect(jsonPath("$.data.currentStreak").value(0))
                .andExpect(jsonPath("$.data.platformDay").isString())
                .andExpect(jsonPath("$.data.nextDayInMillis").value(org.hamcrest.Matchers.greaterThan(0)));
        assertThat(earnedBadges(studentToken)).containsExactly(RewardBadge.QUIZ_STAR.name());
        assertThat(dailyStreakRepository.findByStudentId(studentProfile(email).getId())).isEmpty();
        assertThat(badgeRepository.count()).isEqualTo(catalogueSize);
    }

    @Test
    void lowClassQuizScoreEarnsNoBadge() throws Exception {
        Long quizId = api.publishedClass(api.adminToken(), "Low score class").quizId();
        String studentToken = api.registerStudent(uniqueEmail("reward-low-student"));

        // Two of the five questions wrong: 60 %.
        api.submitQuiz(studentToken, quizId, false, "wrong");

        mockMvc.perform(api.authGet(REWARDS, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalPoints").value(0));
        assertThat(earnedBadges(studentToken)).isEmpty();
    }

    /** The keys of the badges the student's Progress page shows as earned. */
    private List<String> earnedBadges(String studentToken) throws Exception {
        JsonNode progress = api.data(mockMvc.perform(api.authGet("/api/v1/students/progress/overview", studentToken))
                .andExpect(status().isOk())
                .andReturn());
        return progress.path("badges").valueStream()
                .filter(badge -> badge.path("earned").asBoolean())
                .map(badge -> badge.path("key").asText())
                .toList();
    }

}
