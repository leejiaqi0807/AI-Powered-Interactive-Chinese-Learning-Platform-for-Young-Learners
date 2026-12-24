package com.example.aichinese;

import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.LearningApiTestClient.PLAN;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.dto.ai.XiaomeiResponses;
import com.example.aichinese.entity.LearningPlan;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.XiaomeiMemoryNote;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.repository.XiaomeiMemoryNoteRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.XiaomeiMemoryService;
import com.example.aichinese.service.ai.AiPromptBuilder;
import com.example.aichinese.support.ApiIntegrationTest;
import com.fasterxml.jackson.databind.JsonNode;

/**
 * What Talk with Xiaomei remembers, through the API with the AI provider off (S7.14, S7.15): the summary lists the goal of
 * the learner's plan also when SparkBot cannot write the rest, "Forget" takes a note away at once and its Undo brings it
 * back while the Undo window lasts, the plan's goal follows a new goal, and nobody reaches another learner's notes.
 * {@code AiProviderIntegrationTests} covers the facts SparkBot finds in a chat.
 */
class XiaomeiMemoryIntegrationTests extends ApiIntegrationTest {

    private static final String MEMORY = "/api/v1/ai/conversation/memory";
    private static final String NOT_REMEMBERED = "Xiaomei no longer remembers this.";

    @Autowired
    private XiaomeiMemoryNoteRepository noteRepository;

    @Autowired
    private LearningPlanRepository planRepository;

    @Autowired
    private XiaomeiMemoryService memory;

    @Autowired
    private PlatformTransactionManager transactions;

    @Test
    void overlappingSummariesRememberTheSameFactOnce() throws Exception {
        String email = uniqueEmail("xiaomei-concurrent");
        api.registerStudentAccount(email);
        SecurityUserDetails learner = principalFor(email);
        List<String> facts = List.of("Likes noodles");

        var second = withRowLock(jdbc, "users", new TransactionTemplate(transactions),
                () -> memory.remember(learner, facts), () -> memory.remember(learner, facts));
        assertThat(second).extracting(XiaomeiResponses.MemoryNote::text).containsExactly("Likes noodles");
        assertThat(notesOf(email)).extracting(XiaomeiMemoryNote::getText).containsExactly("Likes noodles");
    }

    @Test
    void aClockCorrectionCannotEvictANewerFactBeforeTheOldestOne() throws Exception {
        String email = uniqueEmail("xiaomei-order");
        api.registerStudentAccount(email);
        var learner = principalFor(email);
        var first = memory.remember(learner, List.of("Enjoys tea")).getFirst();
        jdbc.update("update xiaomei_memory_notes set created_at = ? where id = ?",
                LocalDateTime.now().plusHours(1), first.id());
        memory.remember(learner, List.of("Likes coffee", "Studies Chinese"));
        memory.remember(learner, List.of("Plays chess", "Likes music"));
        var latest = memory.remember(learner, List.of("Enjoys reading"));
        assertThat(latest).extracting(XiaomeiResponses.MemoryNote::text)
                .containsExactly("Likes coffee", "Studies Chinese", "Plays chess", "Likes music", "Enjoys reading");
        assertThat(memory.notes(learner)).isEqualTo(latest);
        assertThat(memory.chatContext(user(email))).doesNotContain("Enjoys tea").contains("Likes coffee");
    }

    @Test
    void theOldestNoteMakesRoomExceptWhenItIsBeingRestored() throws Exception {
        String email = uniqueEmail("xiaomei-capacity");
        api.registerStudentAccount(email);
        var learner = principalFor(email);
        var first = memory.remember(learner, List.of("Likes tea", "Likes noodles")).getFirst();
        memory.remember(learner, List.of("Studies Mandarin", "Goes hiking"));
        memory.forget(learner, first.id());

        // A forgotten note still counts as known, and only two new facts can be added per chat.
        assertThat(memory.remember(learner, List.of("LIKES TEA!", "Plays chess", "Enjoys music", "Likes coffee")))
                .extracting(XiaomeiResponses.MemoryNote::text)
                .containsExactly("Likes noodles", "Studies Mandarin", "Goes hiking", "Plays chess", "Enjoys music");
        assertThat(memory.restore(learner, first.id())).extracting(XiaomeiResponses.MemoryNote::text)
                .containsExactly("Likes tea", "Studies Mandarin", "Goes hiking", "Plays chess", "Enjoys music");
        assertThat(memory.remember(learner, List.of("Visits museums", "Likes coffee")))
                .extracting(XiaomeiResponses.MemoryNote::text)
                .containsExactly("Goes hiking", "Plays chess", "Enjoys music", "Visits museums", "Likes coffee");
    }

    @Test
    void theSummaryListsThePlanGoalWithoutTheAiAndForgetAndItsUndoWork() throws Exception {
        String token = api.registerStudent(uniqueEmail("xiaomei-memory-plan"));
        mockMvc.perform(api.authGet(MEMORY, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray())
                .andExpect(jsonPath("$.data").isEmpty());
        api.startTravelPlan(token);

        JsonNode summary = api.data(mockMvc.perform(api.jsonPost("/api/v1/ai/conversation/summary", token, conversation()))
                .andExpect(status().isOk())
                .andReturn());
        assertThat(summary.path("status").asText()).isEqualTo("UNAVAILABLE");
        // A plan built from rules has no goal title: the page names its reason, as the plan pages do.
        assertThat(summary.path("memory")).singleElement().satisfies(note -> {
            assertThat(note.path("planReason").asText()).isEqualTo("TRAVEL");
            assertThat(note.path("text").isNull()).isTrue();
        });
        long goalId = summary.path("memory").get(0).path("id").asLong();

        mockMvc.perform(api.authDelete(MEMORY + "/" + goalId, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray())
                .andExpect(jsonPath("$.data").isEmpty());
        // A forgotten goal stays forgotten: listing the notes again does not bring it back.
        mockMvc.perform(api.authGet(MEMORY, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray())
                .andExpect(jsonPath("$.data").isEmpty());

        mockMvc.perform(api.authPost(MEMORY + "/" + goalId + "/restore", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(goalId))
                .andExpect(jsonPath("$.data[0].planReason").value("TRAVEL"));
    }

    @Test
    void matchingChatFactAndPlanGoalAppearOnceAndStayForgottenTogether() throws Exception {
        String email = uniqueEmail("xiaomei-matching-notes");
        String token = api.registerStudent(email);
        var learner = principalFor(email);
        var fact = memory.remember(learner, List.of("Learning Chinese for travel!")).getFirst();
        api.startTravelPlan(token);

        var notes = memory.notes(learner);
        assertThat(notes).hasSize(1);
        Long id = notes.getFirst().id();
        assertThat(id).isEqualTo(fact.id());
        assertThat(notes.getFirst().planReason()).isNotNull();
        assertThat(memory.forget(learner, id)).isEmpty();
        assertThat(memory.chatContext(user(email))).isEmpty();
        assertThat(memory.restore(learner, id)).hasSize(1);
        assertThat(memory.chatContext(user(email))).containsOnlyOnce("learning Chinese for travel");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aDuplicateFactCannotRevealAnAlreadyForgottenPlan(boolean factFirst) throws Exception {
        String email = uniqueEmail("xiaomei-duplicate-goal");
        String token = api.registerStudent(email);
        var earlier = factFirst ? chatNote(user(email), "Enjoys museums") : null;
        api.startTravelPlan(token);
        var learner = principalFor(email);
        Long id = memory.notes(learner).getFirst().id();
        memory.forget(learner, id);
        if (earlier != null) {
            earlier.setText("Learning Chinese for travel.");
            noteRepository.saveAndFlush(earlier);
        } else {
            chatNote(user(email), "Learning Chinese for travel.");
        }

        assertThat(memory.chatContext(user(email))).isEmpty();
        assertThat(memory.notes(learner)).isEmpty();
        assertThat(memory.restore(learner, id)).hasSize(1);
        assertThat(notesOf(email)).hasSize(1);
    }

    @Test
    void aNewGoalReplacesTheNoteOfTheGoalBefore() throws Exception {
        String email = uniqueEmail("xiaomei-memory-goal");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        mockMvc.perform(api.authGet(MEMORY, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].planReason").value("TRAVEL"));

        LearningPlan plan = planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(
                studentProfile(email).getId()).orElseThrow();
        Long before = notesOf(email).getFirst().getId();
        plan.setGoalText("Two weeks in Shanghai");
        plan.setGoalTitle("Travel to Shanghai");
        planRepository.save(plan);

        mockMvc.perform(api.authGet(MEMORY, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].text").value("Travel to Shanghai"))
                .andExpect(jsonPath("$.data[0].planReason").value("TRAVEL"));
        assertThat(notesOf(email)).singleElement().satisfies(note -> {
            assertThat(note.getId()).isNotEqualTo(before);
            assertThat(note.getText()).isEqualTo("Travel to Shanghai");
        });
    }

    /** SparkBot words the title anew whenever it builds the plan, also for a goal that a plan made by rules had before. */
    @Test
    void aForgottenGoalStaysForgottenWhateverTitleARebuiltPlanGivesIt() throws Exception {
        String email = uniqueEmail("xiaomei-rebuilt-goal");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        var learner = principalFor(email);
        Long id = memory.notes(learner).getFirst().id();
        assertThat(memory.forget(learner, id)).isEmpty();

        LearningPlan plan = planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(
                studentProfile(email).getId()).orElseThrow();
        for (String title : List.of("Everyday Mandarin", "Mandarin for the road")) {
            plan.setGoalTitle(title);
            planRepository.saveAndFlush(plan);
            assertThat(memory.chatContext(user(email))).isEmpty();
            assertThat(memory.notes(learner)).isEmpty();
        }
        // A note of the time when the title told goals apart.
        jdbc.update("update xiaomei_memory_notes set goal_fingerprint = ? where id = ?",
                SecureTokens.sha256Hex(user(email).getId() + ":mandarin for the road"), id);
        assertThat(memory.chatContext(user(email))).isEmpty();
        assertThat(memory.notes(learner)).isEmpty();
        plan.setGoalTitle("Everyday Mandarin");
        planRepository.saveAndFlush(plan);
        assertThat(memory.notes(learner)).isEmpty();
        // Such a note is still known by the title of the plan before when the plan is built again.
        jdbc.update("update xiaomei_memory_notes set goal_fingerprint = ? where id = ?",
                SecureTokens.sha256Hex(user(email).getId() + ":everyday mandarin"), id);
        mockMvc.perform(api.jsonPut(PLAN + "/goal", token, Map.of("basePlanId", plan.getId(), "goal",
                Map.of("reason", "TRAVEL", "goals", List.of("ORDER_FOOD"), "pace", "HOURS_1_TO_2", "focus", List.of()))))
                .andExpect(status().isOk());
        LearningPlan rebuilt = planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(
                studentProfile(email).getId()).orElseThrow();
        assertThat(rebuilt.getId()).isNotEqualTo(plan.getId());
        plan = rebuilt;
        plan.setGoalTitle("Mandarin for a week away");
        planRepository.saveAndFlush(plan);
        assertThat(memory.chatContext(user(email))).isEmpty();
        assertThat(memory.notes(learner)).isEmpty();

        // What the learner wants is another matter.
        plan.setGoalText("Order food in Chengdu");
        planRepository.saveAndFlush(plan);
        assertThat(memory.notes(learner)).extracting(XiaomeiResponses.MemoryNote::text)
                .containsExactly("Mandarin for a week away");
    }

    @Test
    void aForgottenChatNoteComesBackOnlyDuringTheUndoWindowAndIsThenDeletedForGood() throws Exception {
        String email = uniqueEmail("xiaomei-memory-fact");
        String token = api.registerStudent(email);
        User learner = user(email);
        XiaomeiMemoryNote fact = chatNote(learner, "Studies Chinese at school");
        XiaomeiMemoryNote other = chatNote(learner, "Likes bubble tea");

        mockMvc.perform(api.authGet(MEMORY, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].text").value("Studies Chinese at school"))
                .andExpect(jsonPath("$.data[0].planReason").doesNotExist())
                .andExpect(jsonPath("$.data[1].text").value("Likes bubble tea"));
        mockMvc.perform(api.authDelete(MEMORY + "/" + fact.getId(), token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].id").value(other.getId()));
        mockMvc.perform(api.authPost(MEMORY + "/" + fact.getId() + "/restore", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(2));

        mockMvc.perform(api.authDelete(MEMORY + "/" + fact.getId(), token)).andExpect(status().isOk());
        jdbc.update("update xiaomei_memory_notes set forgotten_at = ? where id = ?",
                Timestamp.valueOf(LocalDateTime.now().minusMinutes(11)), fact.getId());
        mockMvc.perform(api.authPost(MEMORY + "/" + fact.getId() + "/restore", token))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.message").value(NOT_REMEMBERED));
        assertThat(noteRepository.findById(fact.getId())).isEmpty();
        assertThat(notesOf(email)).extracting(XiaomeiMemoryNote::getText).containsExactly("Likes bubble tea");
    }

    @Test
    void notesAreTheLearnersOwn() throws Exception {
        String email = uniqueEmail("xiaomei-memory-owner");
        api.registerStudentAccount(email);
        XiaomeiMemoryNote fact = chatNote(user(email), "Studies Chinese at school");
        String otherToken = api.registerStudent(uniqueEmail("xiaomei-memory-other"));

        mockMvc.perform(api.authGet(MEMORY, otherToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isArray())
                .andExpect(jsonPath("$.data").isEmpty());
        mockMvc.perform(api.authDelete(MEMORY + "/" + fact.getId(), otherToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.message").value(NOT_REMEMBERED));
        mockMvc.perform(api.authPost(MEMORY + "/" + fact.getId() + "/restore", otherToken))
                .andExpect(status().isNotFound());
        assertThat(noteRepository.findById(fact.getId())).hasValueSatisfying(
                note -> assertThat(note.getForgottenAt()).isNull());
        // The AI Helper is for learners: admins have no Xiaomei.
        mockMvc.perform(api.authGet(MEMORY, api.adminToken())).andExpect(status().isForbidden());
    }

    @Test
    void deletingTheAccountDeletesEverythingXiaomeiRemembered() throws Exception {
        String email = uniqueEmail("xiaomei-memory-delete");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        User learner = user(email);
        chatNote(learner, "Studies Chinese at school");
        XiaomeiMemoryNote forgotten = chatNote(learner, "Likes bubble tea");
        mockMvc.perform(api.authDelete(MEMORY + "/" + forgotten.getId(), token)).andExpect(status().isOk());
        Long userId = learner.getId();
        assertThat(noteRepository.findByStudentUserIdOrderByIdAsc(userId)).isNotEmpty();

        mockMvc.perform(api.jsonPost("/api/v1/users/me/delete", token, Map.of("confirmEmail", email)))
                .andExpect(status().isOk());

        // Remembered, forgotten and the plan's goal alike: nothing of what the learner told Xiaomei is kept.
        assertThat(noteRepository.findByStudentUserIdOrderByIdAsc(userId)).isEmpty();
    }

    @Test
    void planMemoryFallsBackToTheReasonWhenTheTitleNamesTheLearner() throws Exception {
        String email = uniqueEmail("xiaomei-personal-goal");
        String token = api.registerStudent(email);
        mockMvc.perform(api.jsonPut("/api/v1/users/me/profile", token, Map.of("displayName", "Mei Lin")))
                .andExpect(status().isOk());
        api.startTravelPlan(token);
        User learner = user(email);
        String title = "Travel with Mei Lin";
        LearningPlan plan = planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(
                studentProfile(email).getId()).orElseThrow();
        plan.setGoalTitle(title);
        planRepository.saveAndFlush(plan);

        String context = memory.chatContext(learner);
        var prompt = AiPromptBuilder.buildPrompt(AiFeatureKey.XIAOMEI_CONVERSATION, "en", context, true, List.of(), null);
        assertThat(prompt.userPrompt()).doesNotContain("Mei Lin").contains("learning Chinese for travel");
        mockMvc.perform(api.authGet(MEMORY, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].planReason").value("TRAVEL"))
                .andExpect(jsonPath("$.data[0].text").doesNotExist());
        assertThat(notesOf(email)).singleElement().satisfies(note -> assertThat(note.getText()).isNull());
    }

    @Test
    void aForgottenGoalStaysForgottenWhenARenameMeansItsTitleCannotBeShared() throws Exception {
        String email = uniqueEmail("xiaomei-private-renamed-goal");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        User learner = user(email);
        LearningPlan plan = planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(
                studentProfile(email).getId()).orElseThrow();
        plan.setGoalTitle("Visit Lian in Beijing");
        planRepository.saveAndFlush(plan);
        Long goalId = api.data(mockMvc.perform(api.authGet(MEMORY, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].text").value("Visit Lian in Beijing")).andReturn())
                .get(0).path("id").asLong();
        mockMvc.perform(api.authDelete(MEMORY + "/" + goalId, token)).andExpect(status().isOk());

        // The new name is in the title: the note keeps its id and forgotten state, without the title.
        mockMvc.perform(api.jsonPut("/api/v1/users/me/profile", token, Map.of("displayName", "Lian")))
                .andExpect(status().isOk());
        assertThat(memory.chatContext(learner)).isEmpty();
        mockMvc.perform(api.authGet(MEMORY, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data").isEmpty());
        assertThat(notesOf(email)).singleElement().satisfies(note -> {
            assertThat(note.getId()).isEqualTo(goalId);
            assertThat(note.getForgottenAt()).isNotNull();
            assertThat(note.getText()).isNull();
        });
        mockMvc.perform(api.authPost(MEMORY + "/" + goalId + "/restore", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].text").doesNotExist());
        assertThat(memory.chatContext(user(email))).contains("learning Chinese for travel").doesNotContain("Lian");
    }

    @Test
    void aLegacyOptOutWithoutATitleIsPreservedUntilExplicitUndo() throws Exception {
        String email = uniqueEmail("xiaomei-older-note");
        api.startTravelPlan(api.registerStudent(email));
        var learner = principalFor(email);
        LearningPlan plan = planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(
                studentProfile(email).getId()).orElseThrow();
        plan.setGoalTitle("Visit Beijing");
        planRepository.saveAndFlush(plan);
        Long id = memory.notes(learner).getFirst().id();
        // An older note could lose its title on a rename, leaving only the reason and the time of Forget.
        jdbc.update("""
                update xiaomei_memory_notes set note_text = null, goal_fingerprint = null, forgotten_at = ?
                where id = ?
                """, LocalDateTime.now().minusDays(1), id);
        assertThat(memory.chatContext(user(email))).isEmpty();
        assertThat(memory.remember(learner, List.of("Visit Beijing!"))).isEmpty();
        assertThat(notesOf(email)).singleElement().satisfies(note -> {
            assertThat(note.getGoalFingerprint()).hasSize(64);
            assertThat(note.getText()).isNull();
        });
        assertThat(memory.restore(learner, id)).extracting(XiaomeiResponses.MemoryNote::text)
                .containsExactly("Visit Beijing");
    }

    @ParameterizedTest
    @ValueSource(strings = {"TRAVEL", "OTHER"})
    void changingTheDisplayNameTwiceCannotBringBackAForgottenGoal(String reason) throws Exception {
        String email = uniqueEmail("xiaomei-rename-twice");
        String token = api.registerStudent(email);
        api.startTravelPlan(token);
        var learner = principalFor(email);
        LearningPlan plan = planRepository.findFirstByStudentIdAndActiveTrueOrderByVersionDesc(
                studentProfile(email).getId()).orElseThrow();
        plan.setReason(PlanReason.valueOf(reason));
        plan.setGoalTitle("Visit Lian in Beijing");
        planRepository.saveAndFlush(plan);
        Long id = memory.notes(learner).getFirst().id();
        memory.forget(learner, id);

        for (String name : List.of("Lian", "Mei Tan")) {
            mockMvc.perform(api.jsonPut("/api/v1/users/me/profile", token, Map.of("displayName", name)))
                    .andExpect(status().isOk());
            assertThat(memory.chatContext(user(email))).isEmpty();
            assertThat(memory.notes(learner)).isEmpty();
            assertThat(notesOf(email)).singleElement().satisfies(note -> {
                assertThat(note.getId()).isEqualTo(id);
                assertThat(note.getForgottenAt()).isNotNull();
                assertThat(note.getText()).isNull();
            });
        }

        plan.setGoalTitle("Find a hotel in Shanghai");
        plan.setGoalText("Find a hotel");
        planRepository.saveAndFlush(plan);
        assertThat(memory.chatContext(user(email))).contains("Find a hotel in Shanghai");
        assertThat(memory.notes(learner)).extracting(XiaomeiResponses.MemoryNote::text)
                .containsExactly("Find a hotel in Shanghai");
    }

    @Test
    void aProfileRenameDoesNotAttachTheNewDisplayNameFromAnEarlierFact() throws Exception {
        String email = uniqueEmail("xiaomei-renamed-learner");
        String token = api.registerStudent(email);
        mockMvc.perform(api.jsonPut("/api/v1/users/me/profile", token, Map.of("displayName", "Rui Tan")))
                .andExpect(status().isOk());
        memory.remember(principalFor(email), List.of("Uses the nickname Lian", "Practices before class"));
        assertThat(memory.chatContext(user(email))).contains("Uses the nickname Lian", "Practices before class");

        mockMvc.perform(api.jsonPut("/api/v1/users/me/profile", token, Map.of("displayName", "Lian")))
                .andExpect(status().isOk());
        String context = memory.chatContext(user(email));
        assertThat(context).contains("Practices before class").doesNotContain("Lian");
        // The owner can still inspect and forget a previously saved fact in their own memory list.
        mockMvc.perform(api.authGet(MEMORY, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].text").value("Uses the nickname Lian"));
    }

    private XiaomeiMemoryNote chatNote(User student, String text) {
        XiaomeiMemoryNote note = new XiaomeiMemoryNote();
        note.setStudentUser(student);
        note.setText(text);
        return noteRepository.save(note);
    }

    private List<XiaomeiMemoryNote> notesOf(String email) {
        return noteRepository.findByStudentUserIdOrderByIdAsc(user(email).getId());
    }

    private static Map<String, Object> conversation() {
        return Map.of(
                "scenario", "MEET_XIAOMEI",
                "turns", List.of(
                        Map.of("speaker", "XIAOMEI", "text", "你好！我是小美。今天过得怎么样？"),
                        Map.of("speaker", "STUDENT", "text", "我很好。我在学校学中文。")),
                "languagePreference", "en");
    }
}
