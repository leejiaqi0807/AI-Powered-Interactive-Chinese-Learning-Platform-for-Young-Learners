package com.example.aichinese.learn;

import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.Map;

import org.springframework.test.web.servlet.MockMvc;

import com.example.aichinese.service.learn.PracticeCatalog;
import com.example.aichinese.support.LearningApiTestClient;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * The admin's hint rule per level, changed by a test and put back after it: the test classes share one database, and
 * each expects the rules it found.
 */
final class HintRules implements AutoCloseable {

    private static final String PATH = "/api/v1/admin/ai/hints";

    private final MockMvc mockMvc;
    private final LearningApiTestClient api;
    private final String admin;
    private final JsonNode before;

    private HintRules(MockMvc mockMvc, LearningApiTestClient api, String admin) throws Exception {
        this.mockMvc = mockMvc;
        this.api = api;
        this.admin = admin;
        this.before = read();
    }

    static HintRules saved(MockMvc mockMvc, LearningApiTestClient api) throws Exception {
        return new HintRules(mockMvc, api, api.adminToken());
    }

    JsonNode original() {
        return before.deepCopy();
    }

    String adminToken() {
        return admin;
    }

    /** Change only the new learner's allowance. Preserve the other levels and all hint delays. */
    void setHsk1(int perSet) throws Exception {
        JsonNode levels = original().required("levels");
        ObjectNode first = levels.valueStream()
                .filter(level -> "HSK1".equals(level.required("tier").asText()))
                .map(ObjectNode.class::cast)
                .findFirst().orElseThrow();
        first.put("perSet", perSet);
        update(levels);
    }

    @Override
    public void close() throws Exception {
        update(before.required("levels"));
    }

    static Map<String, Object> questionHint(long questionId, JsonNode run) {
        return Map.of("questionId", questionId,
                "runStartedAt", run.required("runStartedAt").asText(),
                "runSignature", run.required("runSignature").asText());
    }

    static Map<String, Object> practiceHint(PracticeCatalog.Item item, JsonNode run) {
        return Map.of("itemKey", item.key(),
                "runStartedAt", run.required("runStartedAt").asText(),
                "runSignature", run.required("runSignature").asText());
    }

    /** Simulate a client changing the start time while keeping the original signature. */
    static Map<String, Object> withLaterStart(Map<String, Object> hint) {
        var changed = new HashMap<>(hint);
        changed.put("runStartedAt", OffsetDateTime.parse((String) hint.get("runStartedAt")).plusSeconds(1).toString());
        return changed;
    }

    private JsonNode read() throws Exception {
        return api.data(mockMvc.perform(api.authGet(PATH, admin)).andExpect(status().isOk()).andReturn());
    }

    private void update(JsonNode levels) throws Exception {
        String revision = read().required("revision").asText();
        mockMvc.perform(api.jsonPut(PATH, admin, Map.of("levels", levels)).param("expectedRevision", revision))
                .andExpect(status().isOk());
    }
}
