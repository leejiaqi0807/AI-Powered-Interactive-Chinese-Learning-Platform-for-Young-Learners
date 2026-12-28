package com.example.aichinese;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.startsWith;
import static org.junit.jupiter.api.Assertions.assertAll;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.MvcResult;

import com.example.aichinese.config.PlatformProperties;
import com.example.aichinese.dto.audit.AuditQueryParams;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.PlatformSettingsService;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.admin.AuditLogQueryService;
import com.example.aichinese.service.ai.AiLogService;
import com.example.aichinese.service.learn.LearnClock;
import com.example.aichinese.support.ApiIntegrationTest;
import tools.jackson.databind.JsonNode;

import jakarta.persistence.EntityManager;

/** The admin audit log (search, filters, one entry, actions in use, CSV export) and the public health check. */
class AdminAuditLogIntegrationTests extends ApiIntegrationTest {

    private static final String AUDIT = "/api/v1/admin/audit-logs";

    @Autowired
    private LearnClock learnClock;

    @Autowired
    private AuditLogService auditLogService;

    @Autowired
    private EntityManager entityManager;

    @Test
    void settingsShowTheLastWriterEvenAfterAClockCorrection() throws Exception {
        List<Long> ids = new ArrayList<>();
        try {
            for (String actor : List.of("earlier@example.com", "later@example.com")) {
                AuditLog change = new AuditLog();
                change.setActionType(PlatformSettingsService.SETTINGS_UPDATED_ACTION);
                change.setActorEmail(actor);
                change.setCreatedAt(LocalDateTime.now().plusHours(ids.isEmpty() ? 1 : 0));
                ids.add(auditLogRepository.save(change).getId());
            }
            mockMvc.perform(api.authGet("/api/v1/admin/ai/settings", api.adminToken()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.lastChangedBy").value("later@example.com"));
        } finally {
            auditLogRepository.deleteAllById(ids);
        }
    }

    @Test
    void auditLogFindsAnAdminDecisionByKeywordActionActorAndDate() throws Exception {
        String email = uniqueEmail("audit-target");
        api.registerStudentAccount(email);
        Long userId = user(email).getId();
        String adminToken = api.adminToken();
        LocalDate from = learnClock.today();
        mockMvc.perform(api.jsonPost("/api/v1/admin/users/" + userId + "/deactivate", adminToken,
                        Map.of("reason", "Shared the account with another person.")))
                .andExpect(status().isOk());
        LocalDate today = learnClock.today();

        JsonNode entry = api.read(AUDIT + "?actionType=ADMIN_USER_DEACTIVATE&actor="
                                + ADMIN_EMAIL + "&from=" + from + "&to=" + today + "&keyword=" + email, adminToken).path("items").get(0);
        assertThat(entry.path("actionType").asString()).isEqualTo("ADMIN_USER_DEACTIVATE");
        assertThat(entry.path("category").asString()).isEqualTo("ACCOUNT");
        assertThat(entry.path("targetLabel").asString()).isEqualTo("Student " + email);
        assertThat(entry.path("targetUserId").asLong()).isEqualTo(userId);
        assertThat(entry.path("reason").asString()).isEqualTo("Shared the account with another person.");

        mockMvc.perform(api.authGet(AUDIT + "/" + entry.path("id").asLong(), adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.actorEmail").value(ADMIN_EMAIL))
                .andExpect(jsonPath("$.data.actorName").exists());
        mockMvc.perform(api.authGet(AUDIT + "/actions", adminToken))
                .andExpect(jsonPath("$.data", hasItem("ADMIN_USER_DEACTIVATE")));
        mockMvc.perform(api.authGet(AUDIT + "?from=" + today + "&to=" + today.minusDays(1), adminToken))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("The from date must be on or before the to date."));
    }

    /** A translated keyword can match several labels. The page sends their codes in one comma-separated parameter. */
    @Test
    void anActionIsFoundByItsTranslatedLabel() throws Exception {
        String action = "TRANSLATED_" + uniqueSuffix().toUpperCase(Locale.ROOT);
        Long id = saveEntry(action, null);
        try {
            String token = api.adminToken();
            String search = "?keyword=Akaun&actionType=" + action;
            mockMvc.perform(api.authGet(AUDIT + search, token)).andExpect(jsonPath("$.data.totalItems").value(0));
            for (String codes : List.of(action, "ACCOUNT_CREATED," + action)) {
                String matched = search + "&matchedActions=" + codes;
                mockMvc.perform(api.authGet(AUDIT + matched, token))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.items[0].id").value(id));
                mockMvc.perform(api.authGet(AUDIT + "/export" + matched, token))
                        .andExpect(status().isOk())
                        .andExpect(content().string(containsString(action)));
            }
        } finally {
            auditLogRepository.deleteById(id);
        }
    }

    /** A provider change is stored under the feature's key and shown by its name: a search for that name finds it. */
    @Test
    void aProviderChangeIsFoundByTheNameOfItsFeature() throws Exception {
        Long id = saveEntry("ADMIN_AI_PROVIDER_UPDATE", "CHAT_TUTOR");
        try {
            String token = api.adminToken();
            String search = "?keyword=Ask SparkBot";
            mockMvc.perform(api.authGet(AUDIT + search, token)).andExpect(jsonPath("$.data.totalItems").value(0));
            for (String features : List.of("CHAT_TUTOR", "LEARNING_PLAN,CHAT_TUTOR")) {
                mockMvc.perform(api.authGet(AUDIT + search + "&matchedFeatures=" + features, token))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.items[0].id").value(id));
            }
        } finally {
            auditLogRepository.deleteById(id);
        }
    }

    /** The page shows a deleted account's name translated, and says when the keyword is that name. */
    @Test
    void aDeletedAccountIsFoundByItsTranslatedName() throws Exception {
        String action = "DELETED_NAME_" + uniqueSuffix().toUpperCase(Locale.ROOT);
        Long id = saveEntry(action, "Deleted account");
        try {
            String token = api.adminToken();
            String search = "?keyword=Akaun dipadam&actionType=" + action;
            mockMvc.perform(api.authGet(AUDIT + search, token)).andExpect(jsonPath("$.data.totalItems").value(0));
            mockMvc.perform(api.authGet(AUDIT + search + "&matchesDeletedAccounts=true", token))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalItems").value(1))
                    .andExpect(jsonPath("$.data.items[0].id").value(id));
        } finally {
            auditLogRepository.deleteById(id);
        }
    }

    /** The action filters accept every action the column can hold (100 characters) and refuse a longer one. */
    @Test
    void anActionAtTheColumnLimitCanBeSelectedAndExported() throws Exception {
        String prefix = "LIMIT_" + uniqueSuffix().toUpperCase(Locale.ROOT) + "_";
        String action = prefix + "X".repeat(100 - prefix.length());
        Long id = saveEntry(action, null);
        try {
            String token = api.adminToken();
            mockMvc.perform(api.authGet(AUDIT + "/actions", token))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data", hasItem(action)));
            String query = "?actionType=" + action;
            mockMvc.perform(api.authGet(AUDIT + query, token))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].id").value(id));
            String matched = "?keyword=unmatched&matchedActions=" + action;
            mockMvc.perform(api.authGet(AUDIT + "/export" + matched, token))
                    .andExpect(status().isOk()).andExpect(content().string(containsString(action)));
            mockMvc.perform(api.authGet(AUDIT + query + "X", token)).andExpect(status().isBadRequest());
        } finally {
            auditLogRepository.deleteById(id);
        }
    }

    /** Stores an entry with this action, and what it is about, for a test that deletes it again. */
    private Long saveEntry(String action, String targetLabel) {
        AuditLog entry = new AuditLog();
        entry.setActionType(action);
        entry.setTargetLabel(targetLabel);
        return auditLogRepository.save(entry).getId();
    }

    /**
     * From / to are platform days (LearnClock), like "today" everywhere else, whatever zone the server runs in: the
     * first and the last minute of a platform day are both on it, though one of them falls on another server-local day
     * whenever the server's zone is not the platform's.
     */
    @Test
    void dateFiltersArePlatformDays(@Autowired CurrentAccount currentAccount) throws Exception {
        String action = "TEST_PLATFORM_DAY_" + uniqueSuffix().toUpperCase(Locale.ROOT);
        LocalDate day = learnClock.today().minusDays(400);
        ZoneOffset serverOffset = ZoneId.systemDefault().getRules().getOffset(Instant.now());
        String offsetZone = serverOffset.getTotalSeconds() >= 8 * 3600 ? "Pacific/Pago_Pago" : "Pacific/Kiritimati";
        LearnClock crossZoneClock = new LearnClock(new PlatformProperties(offsetZone));
        AuditLogQueryService crossZoneQuery = new AuditLogQueryService(
                auditLogRepository, auditLogService, currentAccount, crossZoneClock, entityManager);
        List<Long> savedIds = new ArrayList<>();
        try {
            seedDayBoundaryEntries(action, learnClock, day, savedIds);
            String adminToken = api.adminToken();

            mockMvc.perform(api.authGet(AUDIT + "?actionType=" + action + "&from=" + day + "&to=" + day, adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalItems").value(2));
            mockMvc.perform(api.authGet(AUDIT + "?actionType=" + action + "&to=" + day.minusDays(1), adminToken))
                    .andExpect(jsonPath("$.data.totalItems").value(0));
            mockMvc.perform(api.authGet(AUDIT + "?actionType=" + action + "&from=" + day.plusDays(1), adminToken))
                    .andExpect(jsonPath("$.data.totalItems").value(0));

            String crossAction = action + "_CROSS";
            LocalDate crossDay = LocalDate.of(2000, 3, 15);
            seedDayBoundaryEntries(crossAction, crossZoneClock, crossDay, savedIds);
            assertThat(countEntries(crossZoneQuery, crossAction, crossDay, crossDay)).isEqualTo(2);
            assertThat(countEntries(crossZoneQuery, crossAction, null, crossDay.minusDays(1))).isZero();
            assertThat(countEntries(crossZoneQuery, crossAction, crossDay.plusDays(1), null)).isZero();
        } finally {
            auditLogRepository.deleteAllById(savedIds);
        }
    }

    private static long countEntries(AuditLogQueryService query, String action, LocalDate from, LocalDate to) {
        var filter = new AuditQueryParams(null, List.of(), List.of(), false, action, null, from, to, null);
        return query.search(filter, 0, 10).totalItems();
    }

    private void seedDayBoundaryEntries(String action, LearnClock clock, LocalDate day, List<Long> savedIds) {
        for (LocalDateTime at : List.of(clock.startOf(day).plusMinutes(1),
                clock.startOf(day.plusDays(1)).minusMinutes(1))) {
            AuditLog entry = new AuditLog();
            entry.setActionType(action);
            entry.setCreatedAt(at);
            savedIds.add(auditLogRepository.save(entry).getId());
        }
    }

    @Test
    void practiceSetAuditEntriesPopulateTargetLabelAndSupportTitleKeywordSearch() throws Exception {
        String adminToken = api.adminToken();
        String setTitle = "Night Market Words " + uniqueSuffix();
        long setId = api.create("/api/v1/admin/practice-sets/FLASHCARDS", adminToken, Map.of(
                "title", setTitle,
                "stage", "GUIDED",
                "hskLevel", 1,
                "items", List.of(
                        Map.of("hanzi", "夜市", "pinyin", "yèshì", "meaning", "night market"),
                        Map.of("hanzi", "小吃", "pinyin", "xiǎochī", "meaning", "street snacks"))));

        try {
            MvcResult searchResult = mockMvc.perform(api.authGet(AUDIT + "?actionType=PRACTICE_SET_CREATE&keyword=" + setTitle, adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalItems").value(1))
                    .andExpect(jsonPath("$.data.items[0].targetLabel").value(setTitle))
                    .andReturn();
            long entryId = api.data(searchResult).path("items").get(0).path("id").asLong();
            assertThat(auditLogRepository.findById(entryId)).get().satisfies(saved -> {
                assertThat(saved.getTargetId()).isEqualTo(setId);
                assertThat(saved.getTargetLabel()).isEqualTo(setTitle);
            });
        } finally {
            deletePracticeSet(PracticeType.FLASHCARDS, setId);
        }
    }

    /** Sign-out and password rows are about the account too: they name it and open it, like the admin's rows above. */
    @Test
    void anAccountsOwnActionsNameAndLinkTheAccount() throws Exception {
        String email = uniqueEmail("audit_own-action");
        String studentToken = api.registerStudent(email);
        Long userId = user(email).getId();
        mockMvc.perform(api.authPost("/api/v1/auth/logout", studentToken)).andExpect(status().isOk());
        // An underscore in a search is not a wildcard: this other address differs from the first one only there.
        String otherToken = api.registerStudent(email.replace('_', '-'));
        mockMvc.perform(api.authPost("/api/v1/auth/logout", otherToken)).andExpect(status().isOk());
        String adminToken = api.adminToken();

        for (String filter : List.of("actor", "keyword")) {
            mockMvc.perform(api.authGet(AUDIT + "?actionType=LOGOUT&" + filter + "=" + email, adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalItems").value(1))
                    .andExpect(jsonPath("$.data.items[0].targetLabel").value("Student " + email))
                    .andExpect(jsonPath("$.data.items[0].targetUserId").value(userId));
        }
    }

    /**
     * The Users page's "View all": the entries by or about one account, by id. A search by the account's current name
     * would miss entries without a label or written under an earlier name, and find accounts whose names contain it.
     */
    @Test
    void theUserFilterListsExactlyTheEntriesByOrAboutOneAccountAndTheExportFollowsIt() throws Exception {
        String suffix = uniqueSuffix();
        String email = uniqueEmail("audit-user-filter");
        String learnerToken = api.registerStudent(email);
        Long userId = user(email).getId();
        rename(userId, "Old name " + suffix);
        // Perform an actor-only action targeting a non-User entity so userId ("by or about") differs from recentAudit ("about only").
        api.report(learnerToken, Map.of("featureKey", "HINT", "reasonCategory", "UNCLEAR_EXPLANATION",
                "aiResponseSnapshot", "Hint " + suffix));
        mockMvc.perform(api.authPost("/api/v1/auth/logout", learnerToken)).andExpect(status().isOk());
        String adminToken = api.adminToken();
        mockMvc.perform(api.jsonPost("/api/v1/admin/users/" + userId + "/deactivate", adminToken,
                        Map.of("reason", "Asked to pause learning.")))
                .andExpect(status().isOk());
        rename(userId, "Mira " + suffix);
        AuditLog unlabelled = new AuditLog();
        unlabelled.setActionType("EMAIL_CONFIRMED");
        unlabelled.setTargetType("User");
        unlabelled.setTargetId(userId);
        unlabelled.setDescription("User confirmed the email address.");
        unlabelled = auditLogRepository.save(unlabelled);
        // Another account whose name contains this one's, with entries of its own.
        String otherEmail = uniqueEmail("audit-user-filter-other");
        api.registerStudentAccount(otherEmail);
        Long otherId = user(otherEmail).getId();
        rename(otherId, "Mira " + suffix + " Lee");
        mockMvc.perform(api.jsonPost("/api/v1/admin/users/" + otherId + "/deactivate", adminToken,
                        Map.of("reason", "Another account.")))
                .andExpect(status().isOk());

        List<String> expected = auditIdsByOrAbout(userId);
        List<String> otherAccounts = auditIdsByOrAbout(otherId);
        assertThat(otherAccounts).isNotEmpty();

        JsonNode items = api.read(AUDIT + "?userId=" + userId + "&size=50", adminToken).path("items");
        mockMvc.perform(api.authGet(AUDIT + "?userId=" + userId + "&size=1&page=1", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(expected.size()))
                .andExpect(jsonPath("$.data.items[0].id").value(items.get(1).path("id").asLong()));
        List<String> listed = items.findValuesAsString("id");
        assertThat(listed).containsExactlyInAnyOrderElementsOf(expected);
        assertThat(items.findValuesAsString("actionType")).contains(
                "ACCOUNT_CREATED", "AI_RESPONSE_REPORT_CREATE", "LOGOUT", "ADMIN_USER_DEACTIVATE", "EMAIL_CONFIRMED");
        assertThat(listed).contains(unlabelled.getId().toString()).doesNotContainAnyElementsOf(otherAccounts);
        // The newest first; the entry without a label is named after the account as it is now.
        JsonNode newest = items.get(0);
        assertThat(newest.path("id").asLong()).isEqualTo(unlabelled.getId());
        assertThat(newest.path("targetLabel").asString()).isEqualTo("Mira " + suffix);
        // With the other filters too; the decision keeps the name the account had then.
        mockMvc.perform(api.authGet(AUDIT + "?userId=" + userId + "&actionType=ADMIN_USER_DEACTIVATE", adminToken))
                .andExpect(jsonPath("$.data.totalItems").value(1))
                .andExpect(jsonPath("$.data.items[0].targetLabel").value("Old name " + suffix))
                .andExpect(jsonPath("$.data.items[0].reason").value("Asked to pause learning."));
        // The user drawer's recent entries are about the account only (excluding non-User targets such as AI reports).
        JsonNode recent = api.read("/api/v1/admin/users/" + userId, adminToken).path("recentAudit");
        assertThat(recent.get(0).path("id").asLong()).isEqualTo(unlabelled.getId());
        assertThat(recent.findValuesAsString("actionType"))
                .containsSubsequence("EMAIL_CONFIRMED", "ADMIN_USER_DEACTIVATE", "LOGOUT", "ACCOUNT_CREATED")
                .doesNotContain("AI_RESPONSE_REPORT_CREATE");

        String csv = mockMvc.perform(api.authGet(AUDIT + "/export?userId=" + userId, adminToken))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(csv.split("\r\n")).hasSize(expected.size() + 1);
        assertThat(csv).contains(",Old name " + suffix + "," + email + ",Asked to pause learning.,",
                        ",Mira " + suffix + "," + email + ",,User confirmed the email address.",
                        ",AI_RESPONSE_REPORT_CREATE,")
                .doesNotContain("Another account.");
    }

    private List<String> auditIdsByOrAbout(long userId) {
        return jdbc.queryForList("""
                select id from audit_logs
                where actor_user_id = ? or (target_type = 'User' and target_id = ?)
                """, String.class, userId, userId);
    }

    private void rename(Long userId, String name) {
        User account = userRepository.findById(userId).orElseThrow();
        account.setDisplayName(name);
        userRepository.save(account);
    }

    /** Two learners can have one name: the address finds what admins did to an account and says which one it was. */
    @Test
    void anAccountsAddressFindsTheEntriesAboutItAndTellsNamesakesApart() throws Exception {
        String adminToken = api.adminToken();
        String name = "Nur Aisyah " + uniqueSuffix();
        String email = uniqueEmail("audit-namesake");
        String namesake = uniqueEmail("audit-other-namesake");
        for (String address : List.of(email, namesake)) {
            api.registerStudentAccount(address);
            Long id = user(address).getId();
            rename(id, name);
            mockMvc.perform(api.jsonPost("/api/v1/admin/users/" + id + "/deactivate", adminToken,
                            Map.of("reason", "Asked to pause.")))
                    .andExpect(status().isOk());
        }

        JsonNode found = api.okData(api.authGet(AUDIT, adminToken).param("keyword", email.toUpperCase(Locale.ROOT)))
                .path("items");
        assertThat(found.findValuesAsString("actionType")).containsExactlyInAnyOrder("ACCOUNT_CREATED", "ADMIN_USER_DEACTIVATE");
        assertThat(found.findValuesAsString("targetEmail")).containsOnly(email);

        String csv = mockMvc.perform(api.authGet(AUDIT + "/export", adminToken)
                        .param("keyword", name).param("actionType", "ADMIN_USER_DEACTIVATE"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat(csv).contains("," + name + "," + email + ",Asked to pause.,",
                "," + name + "," + namesake + ",Asked to pause.,");
    }

    @Test
    void aSessionEndedAfterAuthenticationCannotExportEitherLog(
            @Autowired AuthService auth, @Autowired AuditLogQueryService audit, @Autowired AiLogService usage) {
        var admin = principalFor(ADMIN_EMAIL);
        auth.logout(admin);
        long before = auditLogRepository.count();

        var filter = new AuditQueryParams(null, List.of(), List.of(), false, null, null, null, null, null);
        var usageFilter = AiLogService.UsageFilter.parse(null, null, null);
        assertAll(
                () -> assertHttpError(() -> audit.exportCsv(admin, filter), 401),
                () -> assertHttpError(() -> usage.exportUsageLogsCsv(admin, usageFilter), 401),
                () -> assertThat(auditLogRepository.count()).isEqualTo(before));
    }

    @Test
    void auditLogExportsTheFilteredEntriesAsCsv() throws Exception {
        String adminToken = api.adminToken();
        String email = uniqueEmail("audit-export");
        api.registerStudentAccount(email);
        mockMvc.perform(api.jsonPost("/api/v1/admin/users/" + user(email).getId() + "/deactivate", adminToken,
                        Map.of("reason", "=1+1")))
                .andExpect(status().isOk());

        MvcResult exportResult = mockMvc.perform(api.authGet(
                        AUDIT + "/export?actionType=ADMIN_USER_DEACTIVATE&keyword=" + email, adminToken))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", startsWith("text/csv")))
                .andExpect(header().string("Content-Disposition", startsWith("attachment;")))
                .andExpect(content().string(startsWith(
                        "\uFEFFTime,Action,Category,Actor,Actor email,Target,Target email,Reason,Description")))
                // A reason a spreadsheet would run as a formula is written as plain text.
                .andExpect(content().string(containsString(",'=1+1,")))
                .andReturn();
        // The download of names and addresses leaves its own trace tied to this request id and actor.
        assertThat(auditForRequest(exportResult.getResponse().getHeader("X-Request-Id"), "AUDIT_LOG_EXPORTED"))
                .hasValueSatisfying(entry -> assertThat(entry.getActorEmail()).isEqualTo(ADMIN_EMAIL));
    }

    @Test
    void healthCheckReportsTheServerWithItsDatabaseAndTheAiProvider() throws Exception {
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("UP"))
                .andExpect(jsonPath("$.data.ai").value("UNAVAILABLE"));
    }
}
