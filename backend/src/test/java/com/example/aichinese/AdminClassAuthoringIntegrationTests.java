package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.ResultMatcher;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.LearningModule;
import com.example.aichinese.repository.LessonRepository;
import com.example.aichinese.service.classes.ClassAuthoringService;
import com.example.aichinese.service.classes.ClassContentSupport;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.LearningApiTestClient;
import com.example.aichinese.support.LearningApiTestClient.PublishedClass;
import com.example.aichinese.support.TestUploadFixtures;
import tools.jackson.databind.JsonNode;

import jakarta.persistence.EntityManager;

/**
 * Admin › Content › Classes end to end: every admin authors every class, with no review. A class goes live with 2 units
 * holding 4 to 6 published lessons; a lesson is published complete (a video, key phrases, its 3 activity slots and a
 * quiz of exactly 5 questions, none an unchecked AI draft); edits of a published lesson wait in a working copy until
 * they are published or discarded; archiving makes a class or lesson read-only until it is restored; only a draft class
 * is deleted.
 */
class AdminClassAuthoringIntegrationTests extends ApiIntegrationTest {

    private static final String ADMIN = "/api/v1/admin";
    private static final String STUDENT = "/api/v1/students/classes";
    private static final String CLASS_ARCHIVED = "Restore the class before you edit it.";

    @Autowired
    private LessonRepository lessonRepository;

    @Autowired
    private ClassContentSupport classContent;

    @Autowired
    private UploadProperties uploadProperties;

    @Test
    void videoReadbackRequiresTheReceiptOfTheCurrentRecording() throws Exception {
        String admin = api.adminToken();
        long course = api.draftClass(admin, "Video readback " + uniqueSuffix());
        long id = api.draftLesson(admin, api.unit(admin, course, "First unit"), "Draft");
        String path = ADMIN + "/lessons/" + id;
        String operation = UUID.randomUUID().toString();
        MockMultipartFile file = new MockMultipartFile("file", "lesson.mp4", "video/mp4", TestUploadFixtures.minimalMp4());
        var saved = api.okData(api.authMultipart(path + "/video", admin).file(file)
                .param("operationId", operation).param("title", "Clock").param("durationSeconds", "280"));
        long source = saved.requiredAt("/video/sourceVideoId").asLong();

        mockMvc.perform(api.authGet(path, admin).param("operationId", operation))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.video.sourceVideoId").value(source));
        mockMvc.perform(api.authGet(path, admin).param("operationId", UUID.randomUUID().toString()))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authMultipart(path + "/video", admin).file(file)
                        .param("operationId", operation).param("title", "Another upload"))
                .andExpect(status().isConflict());

        api.uploadLessonVideo(admin, id, "Clock");
        assertThat(api.read(path, admin).requiredAt("/video/sourceVideoId").asLong()).isNotEqualTo(source);
        mockMvc.perform(api.authGet(path, admin).param("operationId", operation)).andExpect(status().isConflict());
    }

    @Test
    void editingDraftMaterialKeepsUnchangedRowsAndOnlyGrowsOrShrinksTheTail() throws Exception {
        String admin = api.adminToken();
        long course = api.draftClass(admin, "Draft rows " + uniqueSuffix());
        long id = api.draftLesson(admin, api.unit(admin, course, "First unit"), "Draft");
        String path = ADMIN + "/lessons/" + id;
        JsonNode editor = api.readyLesson(admin, id);
        long game = editor.requiredAt("/activities/2/id").asLong();
        String pairs = "select id from matching_game_items where matching_game_id = ? order by sort_order";
        var original = jdbc.queryForList(pairs, Long.class, game);
        assertThat(original).hasSize(2);
        var material = List.of(Map.of("chinese", "你好", "pinyin", "nǐ hǎo", "meaning", "hello"),
                Map.of("chinese", "再见", "pinyin", "zàijiàn", "meaning", "bye"),
                Map.of("chinese", "谢谢", "pinyin", "xièxie", "meaning", "thanks"));
        String cardRows = "select id from flashcard_items where flashcard_id = ? order by sort_order";
        long cards = editor.requiredAt("/activities/0/id").asLong();
        String phrases = "select id from lesson_key_phrases where lesson_id = ? order by sort_order";
        long firstPhrase = jdbc.queryForObject(phrases, Long.class, id);
        List<Long> savedCards = List.of();
        for (int size : List.of(3, 2)) {
            var items = material.subList(0, size);
            mockMvc.perform(api.jsonPut(path + "/activities/MATCHING/" + game, admin,
                            Map.of("type", "MATCHING", "title", "Greetings", "pairs", items)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.activities[2].pairs[1].meaning").value("bye"));
            assertThat(jdbc.queryForList(pairs, Long.class, game)).hasSize(size).startsWith(original.toArray(Long[]::new));
            mockMvc.perform(api.jsonPut(path + "/content", admin, Map.of("title", "Draft", "keyPhrases", items)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.keyPhrases[1].meaning").value("bye"));
            assertThat(jdbc.queryForList(phrases, Long.class, id)).hasSize(size).startsWith(firstPhrase);
            mockMvc.perform(api.jsonPut(path + "/activities/FLASHCARDS/" + cards, admin,
                            Map.of("type", "FLASHCARDS", "title", "Cards", "cards", items)))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.activities[0].cards.length()").value(size));
            var current = jdbc.queryForList(cardRows, Long.class, cards);
            if (!savedCards.isEmpty()) {
                assertThat(current).isEqualTo(savedCards.subList(0, size));
            }
            savedCards = current;
        }

        var question = editor.requiredAt("/quiz/questions/0");
        var edit = new HashMap<String, Object>(LearningApiTestClient.quizQuestions().getFirst());
        edit.put("questionText", "Which option is a greeting?");
        mockMvc.perform(api.jsonPut(path + "/questions/" + question.required("id").asLong(), admin, edit))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.questions[0].options[0].id")
                        .value(question.requiredAt("/options/0/id").asLong()));
    }

    @Test
    void unchangedSavesKeepDraftAndWorkingCopyVersionsAndOptionIds() throws Exception {
        String admin = api.adminToken();
        long classId = api.draftClass(admin, "Stable editor " + uniqueSuffix());
        long id = api.draftLesson(admin, api.unit(admin, classId, "First unit"), "Draft");
        String path = ADMIN + "/lessons/" + id;
        JsonNode draft = api.readyLesson(admin, id);
        assertUnchangedSaves(admin, path, draft);

        api.publishLesson(admin, id);
        JsonNode copy = api.data(mockMvc.perform(api.jsonPut(path + "/content", admin, content("Working copy")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true)).andReturn());
        assertUnchangedSaves(admin, path, copy);
        var removed = api.okData(api.authDelete(path + "/video", admin));
        mockMvc.perform(api.authDelete(path + "/video", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.updatedAt").value(removed.required("updatedAt").asString()));
    }

    private void assertUnchangedSaves(String admin, String path, JsonNode editor) throws Exception {
        String question = path + "/questions/" + editor.requiredAt("/quiz/questions/0/id").asLong();
        String quiz = path + "/quizzes/" + editor.requiredAt("/quiz/id").asLong();
        String cards = path + "/activities/FLASHCARDS/" + editor.requiredAt("/activities/0/id").asLong();
        for (var save : List.of(
                api.jsonPut(path + "/content", admin, content(editor.required("title").asString())),
                api.jsonPut(cards, admin, Map.of("type", "FLASHCARDS", "title", "Greeting cards", "cards", List.of())),
                api.jsonPut(quiz, admin, Map.of("hintsAllowed", true)),
                api.jsonPut(question, admin, LearningApiTestClient.quizQuestions().getFirst()),
                api.authPost(question + "/keep", admin))) {
            JsonNode result = api.okData(save.param("expectedUpdatedAt", editor.required("updatedAt").asString()));
            assertThat(result).isEqualTo(editor);
        }
    }

    @Test
    void staleEditorsCannotPublishOverwriteOrDiscardSomeoneElsesLessonDraft() throws Exception {
        String admin = api.adminToken();
        var course = api.publishedClass(admin, "Revision checks " + uniqueSuffix(), "Live");
        String path = ADMIN + "/lessons/" + course.lessonId();
        String previous = api.read(path, admin).required("updatedAt").asString();
        var saved = api.okData(api.jsonPut(path + "/content", admin, content("First draft"))
                .param("expectedUpdatedAt", previous));
        String first = saved.required("updatedAt").asString();
        assertThat(first).isNotEqualTo(previous);
        var updated = api.okData(api.jsonPut(path + "/quizzes/" + saved.at("/quiz/id").asLong(),
                admin, Map.of("hintsAllowed", false)).param("expectedUpdatedAt", first));
        String latest = updated.required("updatedAt").asString();
        assertThat(latest).isNotEqualTo(first);
        for (var change : List.of(api.authPost(path + "/publish", admin), api.authPost(path + "/archive", admin),
                api.authDelete(path + "/revision", admin), api.authDelete(path + "/video", admin),
                api.authDelete(path + "/questions/" + updated.at("/quiz/questions/0/id").asLong(), admin),
                api.jsonPut(path + "/content", admin, content("Stale edit")))) {
            mockMvc.perform(change.param("expectedUpdatedAt", first)).andExpect(status().isConflict());
        }
        var discarded = api.data(mockMvc.perform(api.authDelete(path + "/revision", admin)
                        .param("expectedUpdatedAt", latest))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.title").value("Live")).andReturn());
        assertThat(discarded.required("updatedAt").asString()).isNotIn(first, latest, previous);
        mockMvc.perform(api.authPost(path + "/archive", admin).param("expectedUpdatedAt", previous))
                .andExpect(status().isConflict());
    }

    @Test
    void deletingADraftChecksChangesToItsLessonsAndUnitRenameChecksTheUnit() throws Exception {
        String admin = api.adminToken();
        long id = api.draftClass(admin, "Draft protection " + uniqueSuffix());
        long unit = api.unit(admin, id, "First unit");
        long lesson = api.draftLesson(admin, unit, "First lesson");
        String path = ADMIN + "/classes/" + id;
        var before = api.read(path, admin);
        String classVersion = before.required("updatedAt").asString();
        String unitVersion = before.requiredAt("/units/0/updatedAt").asString();
        api.readyLesson(admin, lesson);
        mockMvc.perform(api.authDelete(path, admin).param("expectedUpdatedAt", classVersion))
                .andExpect(status().isConflict());
        String revision = before.required("detailsRevision").asString();
        var edited = details("Updated details " + uniqueSuffix(), 2);
        mockMvc.perform(api.jsonPut(path, admin, edited).param("expectedRevision", revision)
                        .param("expectedUpdatedAt", classVersion))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPut(path, admin, edited).param("expectedRevision", revision))
                .andExpect(status().isOk());
        String unitPath = ADMIN + "/units/" + unit;
        var renamed = api.okData(api.jsonPut(unitPath, admin, Map.of("title", "Edited"))
                .param("expectedUpdatedAt", unitVersion));
        mockMvc.perform(api.jsonPut(unitPath, admin, Map.of("title", "Older edit")).param("expectedUpdatedAt", unitVersion))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authDelete(path, admin).param("expectedUpdatedAt", renamed.required("updatedAt").asString()))
                .andExpect(status().isOk());
    }

    @Test
    void newlyAuthoredActivitiesUseTheirLessonSlotsRegardlessOfInsertionOrder() throws Exception {
        String admin = api.adminToken();
        long classId = api.draftClass(admin, "Activity slots " + uniqueSuffix());
        long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit"), "Family");
        String activities = ADMIN + "/lessons/" + lessonId + "/activities";
        mockMvc.perform(api.jsonPost(activities, admin, Map.of(
                        "type", "MATCHING", "title", "Match", "pairs", List.of(
                                Map.of("chinese", "妈妈", "pinyin", "māma", "meaning", "mum"),
                                Map.of("chinese", "爸爸", "pinyin", "bàba", "meaning", "dad")))))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPost(activities, admin, Map.of("type", "FLASHCARDS", "title", "Cards", "cards", List.of())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.activities[*].type", contains("FLASHCARDS", "MATCHING")))
                .andExpect(jsonPath("$.data.activities[*].number", contains(1, 3)));
    }

    /**
     * A lesson's Flashcards activity has cards of its own (one without any reviews the key
     * phrases), and each quiz answer may carry feedback the learner reads on that wrong pick. Changes published to a
     * lesson of a published class tell its learners ("Lesson updated").
     */
    @Test
    void flashcardsHaveTheirOwnCardsAnswersTheirFeedbackAndLearnersHearOfPublishedChanges() throws Exception {
        String admin = api.adminToken();
        String classTitle = "Hawker cards " + uniqueSuffix();
        PublishedClass published = api.publishedClass(admin, classTitle, "Hawker food");
        String email = uniqueEmail("cards-student");
        String studentToken = api.registerStudent(email);
        api.join(studentToken, published.classId());
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        JsonNode flashcards = api.read(lesson, admin).path("activities").get(0);
        assertThat(flashcards.path("type").asString()).isEqualTo("FLASHCARDS");
        assertThat(flashcards.path("cards").size()).isZero();
        String play = STUDENT + "/activities/FLASHCARDS/" + flashcards.path("id").asLong();
        mockMvc.perform(api.authGet(play, studentToken))
                .andExpect(jsonPath("$.data.cards.length()").value(1))
                .andExpect(jsonPath("$.data.cards[0].chinese").value("你好"));

        Map<String, Object> cards = Map.of("type", "FLASHCARDS", "title", "Hawker words",
                "cards", List.of(
                        Map.of("chinese", "鸡饭", "pinyin", "jīfàn", "meaning", "chicken rice"),
                        Map.of("chinese", "面", "pinyin", "miàn", "meaning", "noodles")));
        mockMvc.perform(api.jsonPut(lesson + "/activities/FLASHCARDS/" + flashcards.path("id").asLong(), admin, cards))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true))
                .andExpect(jsonPath("$.data.activities[0].cards.length()").value(2))
                .andExpect(jsonPath("$.data.activities[0].cards[0].meaning").value("chicken rice"));
        // Learners keep the published version until the changes are published.
        mockMvc.perform(api.authGet(play, studentToken)).andExpect(jsonPath("$.data.cards[0].chinese").value("你好"));
        assertThat(notificationsOf(email)).isEmpty();

        mockMvc.perform(api.authPost(lesson + "/publish", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(play, studentToken))
                .andExpect(jsonPath("$.data.cards.length()").value(2))
                .andExpect(jsonPath("$.data.cards[0].chinese").value("鸡饭"))
                .andExpect(jsonPath("$.data.cards[1].pinyin").value("miàn"));
        assertThat(notificationsOf(email)).singleElement().satisfies(notification -> {
            assertThat(notification.getTitle()).isEqualTo("Lesson updated");
            assertThat(notification.getMessage())
                    .isEqualTo("“Hawker food” in " + classTitle + " was updated with new content.");
            assertThat(notification.getTargetPath())
                    .isEqualTo("/student/classes/" + published.classId() + "/lessons/" + published.lessonId());
        });

        // The first question answered wrong: the review shows that answer's feedback.
        JsonNode result = api.submitQuiz(studentToken, published.quizId(), false, "hǎo");
        JsonNode questions = result.path("questions");
        JsonNode first = questions.get(0);
        assertThat(first.path("correct").asBoolean()).isFalse();
        assertThat(first.path("optionFeedback").asString()).isEqualTo("That's goodbye.");
        assertThat(questions.get(2).path("optionFeedback").isNull()).isTrue();
    }

    /**
     * A draft class goes live once its 2 units hold 4 to 6 published lessons; it is published once. A class has 2 units:
     * a third is refused.
     */
    @Test
    void aClassIsPublishedWithTwoUnitsOfFourToSixPublishedLessons() throws Exception {
        String admin = api.adminToken();
        Long classId = api.draftClass(admin, "Shape class " + uniqueSuffix());
        Long firstUnit = api.unit(admin, classId, "Unit 1");
        Long secondUnit = api.unit(admin, classId, "Unit 2");
        mockMvc.perform(api.jsonPost(ADMIN + "/classes/" + classId + "/units", admin, Map.of("title", "Unit 3")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("A class has 2 units."));
        for (int number = 1; number <= 3; number++) {
            api.publishedLesson(admin, firstUnit, "Lesson " + number);
        }
        // 3 published lessons, all in one unit; a draft lesson in the second unit does not count.
        Long draftLesson = api.draftLesson(admin, secondUnit, "Lesson 4");
        mockMvc.perform(api.authGet(ADMIN + "/classes/" + classId, admin))
                .andExpect(jsonPath("$.data.canPublish").value(false));
        mockMvc.perform(api.authPost(ADMIN + "/classes/" + classId + "/publish", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("To publish a class, give it 2 units with 4 to 6 published lessons in all, at least one in each unit."));

        api.readyLesson(admin, draftLesson);
        api.publishLesson(admin, draftLesson);
        // A draft lesson beside them does not count either, and does not stop the class.
        api.draftLesson(admin, secondUnit, "Lesson 5");
        mockMvc.perform(api.authGet(ADMIN + "/classes/" + classId, admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("DRAFT"))
                .andExpect(jsonPath("$.data.lessonCount").value(5))
                .andExpect(jsonPath("$.data.units.length()").value(2))
                .andExpect(jsonPath("$.data.canPublish").value(true));
        mockMvc.perform(get("/api/v1/public/classes/" + classId)).andExpect(status().isNotFound());

        mockMvc.perform(api.authPost(ADMIN + "/classes/" + classId + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Class published."))
                .andExpect(jsonPath("$.data.status").value("PUBLISHED"))
                .andExpect(jsonPath("$.data.canPublish").value(false));
        mockMvc.perform(get("/api/v1/public/classes/" + classId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.summary.lessonCount").value(4));
        mockMvc.perform(api.authPost(ADMIN + "/classes/" + classId + "/publish", admin))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Only a draft class can be published."));
        // The units added while the class was a draft are draft edits: not audited.
        assertThat(auditActionsAbout("CoursePackage", classId))
                .containsExactlyInAnyOrder("ADMIN_CLASS_CREATE", "ADMIN_CLASS_PUBLISH");
    }

    /**
     * Only a published class is archived (a draft is deleted instead). An archived class leaves the catalogue and is
     * read-only until an admin restores it.
     */
    @Test
    void anArchivedClassIsReadOnlyUntilItIsRestored() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Archive class " + uniqueSuffix());
        Long draftId = api.draftClass(admin, "Archive draft " + uniqueSuffix());
        String classPath = ADMIN + "/classes/" + published.classId();

        mockMvc.perform(api.authPost(ADMIN + "/classes/" + draftId + "/archive", admin))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Only a published class can be archived. Delete a draft class instead."));
        mockMvc.perform(api.authPost(classPath + "/restore", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Only an archived class can be restored."));
        mockMvc.perform(api.authPost(classPath + "/archive", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ARCHIVED"));
        mockMvc.perform(api.authPost(classPath + "/archive", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Class has already been archived."));

        mockMvc.perform(get("/api/v1/public/classes/" + published.classId())).andExpect(status().isNotFound());
        mockMvc.perform(api.jsonPut(classPath, admin, details("Renamed while archived", null)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(CLASS_ARCHIVED));
        mockMvc.perform(api.jsonPost(classPath + "/units", admin, Map.of("title", "Unit 3")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(CLASS_ARCHIVED));
        mockMvc.perform(api.jsonPost(ADMIN + "/units/" + published.unitId() + "/lessons", admin, Map.of("title", "New")))
                .andExpect(status().isConflict());
        mockMvc.perform(api.jsonPut(ADMIN + "/lessons/" + published.lessonId() + "/content", admin, content("Archived")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(CLASS_ARCHIVED));
        mockMvc.perform(api.authGet(ADMIN + "/lessons/" + published.lessonId(), admin))
                .andExpect(jsonPath("$.data.classStatus").value("ARCHIVED"))
                .andExpect(jsonPath("$.data.editable").value(false));
        mockMvc.perform(api.authDelete(classPath, admin))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Only a draft class can be deleted."));

        mockMvc.perform(api.authPost(classPath + "/restore", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
        mockMvc.perform(get("/api/v1/public/classes/" + published.classId())).andExpect(status().isOk());
        // Editable again: a unit of the published class is renamed (and audited); it still has its 2 units.
        mockMvc.perform(api.jsonPut(ADMIN + "/units/" + published.unitId(), admin, Map.of("title", "Email: a note")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.units[0].title").value("Email: a note"));
        mockMvc.perform(api.jsonPost(classPath + "/units", admin, Map.of("title", "Unit 3")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("A class has 2 units."));
        assertThat(auditActionsAbout("CoursePackage", published.classId()))
                .contains("ADMIN_CLASS_ARCHIVE", "ADMIN_CLASS_RESTORE", "ADMIN_CLASS_UNIT_RENAME")
                .doesNotContain("ADMIN_CLASS_UNIT_ADD");
        // The titles are quoted as they were typed.
        assertThat(auditEntriesAbout("CoursePackage", published.classId())).extracting(AuditLog::getDescription)
                .contains("Admin renamed the unit \"Unit 1\" of a published class to \"Email: a note\".");
    }

    /** A draft class goes with its units and lessons (with every part of them); a published class never does. */
    @Test
    void onlyADraftClassIsDeleted() throws Exception {
        String admin = api.adminToken();
        Long classId = api.draftClass(admin, "Delete class " + uniqueSuffix());
        Long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit 1"), "Doomed lesson");
        api.readyLesson(admin, lessonId);

        mockMvc.perform(api.authDelete(ADMIN + "/classes/" + classId, admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Draft class deleted."));

        mockMvc.perform(api.authGet(ADMIN + "/classes/" + classId, admin)).andExpect(status().isNotFound());
        mockMvc.perform(api.authGet(ADMIN + "/lessons/" + lessonId, admin)).andExpect(status().isNotFound());
        assertThat(lessonRepository.findById(lessonId)).isEmpty();
        assertThat(auditActionsAbout("CoursePackage", classId)).contains("ADMIN_CLASS_DELETE");

        PublishedClass published = api.publishedClass(admin, "Kept class " + uniqueSuffix());
        mockMvc.perform(api.authDelete(ADMIN + "/classes/" + published.classId(), admin))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Only a draft class can be deleted."));
    }

    @Test
    @Transactional(isolation = Isolation.READ_COMMITTED)
    void aDraftClassAndItsNewUnitCanBeDeletedInTheSameTransaction(
            @Autowired ClassAuthoringService authoring, @Autowired EntityManager entityManager) {
        var admin = principalFor(LearningApiTestClient.ADMIN_EMAIL);
        long classId = authoring.createClass(admin,
                new ClassRequests.ClassDetails("Temporary class", null, null, null), null).id();
        authoring.addUnit(admin, classId, new ClassRequests.UnitTitle("Temporary unit"), null);
        long moduleId = jdbc.queryForObject("select id from learning_modules where course_package_id = ?", Long.class, classId);
        LearningModule unit = entityManager.find(LearningModule.class, moduleId);
        assertThat(entityManager.contains(unit)).isTrue();

        authoring.deleteClass(admin, classId, null);
        entityManager.flush();

        assertThat(entityManager.find(LearningModule.class, moduleId)).isNull();
    }

    /**
     * The checklist names what a lesson still needs; it is published only when nothing is missing. Its activities are 3
     * fixed slots and it has one quiz of exactly 5 questions.
     */
    @Test
    void aLessonIsPublishedOnlyWhenComplete() throws Exception {
        String admin = api.adminToken();
        String classTitle = "Checklist class " + uniqueSuffix();
        Long classId = api.draftClass(admin, classTitle);
        Long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit 1"), "Checklist lesson");
        String lesson = ADMIN + "/lessons/" + lessonId;

        mockMvc.perform(api.authGet(lesson, admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("DRAFT"))
                .andExpect(jsonPath("$.data.videoUploadMaxBytes").value(3072))
                .andExpect(jsonPath("$.data.checklist.missing").value(
                        contains("VIDEO", "KEY_PHRASES", "ACTIVITIES", "QUIZ")));
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(
                        "To publish, add a video, key phrases, all 3 activities and a 5-question quiz."));

        JsonNode ready = api.readyLesson(admin, lessonId);
        assertThat(ready.path("checklist").path("missing")).isEmpty();
        JsonNode quiz = ready.required("quiz");
        assertThat(quiz.path("questions").size()).isEqualTo(5);
        String quizQuestionsPath = lesson + "/quizzes/" + quiz.path("id").asLong() + "/questions";
        List<Map<String, ?>> sampleQuestions = LearningApiTestClient.quizQuestions();

        // One activity per slot, one quiz, and no sixth question.
        mockMvc.perform(api.jsonPost(lesson + "/activities", admin, Map.of("type", "MATCHING", "title", "Second",
                        "pairs", List.of(Map.of("chinese", "你好", "pinyin", "nǐ hǎo", "meaning", "hello"),
                                Map.of("chinese", "再见", "pinyin", "zàijiàn", "meaning", "goodbye")))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This lesson already has an activity of this type."));
        mockMvc.perform(api.jsonPost(lesson + "/quizzes", admin, Map.of("hintsAllowed", false)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This lesson already has a quiz."));
        mockMvc.perform(api.jsonPost(quizQuestionsPath, admin, sampleQuestions.get(2)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("A lesson quiz has exactly 5 questions. Delete one to add another."));

        // Four questions: the quiz is not ready.
        mockMvc.perform(api.authDelete(lesson + "/questions/" + quiz.path("questions").get(4).path("id").asLong(), admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.questions.length()").value(4))
                .andExpect(jsonPath("$.data.checklist.missing[0]").value("QUIZ"));

        // A question taken from the AI draft is an unchecked AI draft: publishing waits until an admin keeps it.
        Map<String, Object> drafted = new HashMap<>(sampleQuestions.get(4));
        drafted.put("aiDraft", true);
        JsonNode withDraft = api.data(mockMvc.perform(api.jsonPost(quizQuestionsPath, admin, drafted))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.questions[4].aiDraft").value(true))
                .andExpect(jsonPath("$.data.quiz.questions[0].aiDraft").value(false))
                .andExpect(jsonPath("$.data.checklist.missing").value(contains("AI_DRAFTS")))
                .andReturn());
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(
                        "Check the AI-drafted quiz questions before you publish: keep or edit each one."));
        long draftedId = withDraft.required("quiz").path("questions").get(4).path("id").asLong();
        mockMvc.perform(api.authPost(lesson + "/questions/" + draftedId + "/keep", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Question kept."))
                .andExpect(jsonPath("$.data.quiz.questions[4].aiDraft").value(false))
                .andExpect(jsonPath("$.data.checklist.missing").isEmpty());

        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Lesson published."))
                .andExpect(jsonPath("$.data.status").value("PUBLISHED"))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(false));
        // A new draft lesson and its edits are not audited; publishing it is, with the class the lesson is in.
        assertThat(auditEntriesAbout("Lesson", lessonId)).extracting(AuditLog::getActionType, AuditLog::getTargetLabel)
                .containsExactly(tuple("ADMIN_LESSON_PUBLISH", "Checklist lesson · " + classTitle));
    }

    @Test
    void publishingRequiresMediaForStoredListeningAndImageQuestions() throws Exception {
        String admin = api.adminToken();
        long classId = api.draftClass(admin, "Media checklist " + uniqueSuffix());
        long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit"), "Media questions");
        String lesson = ADMIN + "/lessons/" + lessonId;
        JsonNode editor = api.readyLesson(admin, lessonId);
        long questionId = editor.required("quiz").path("questions").get(0).path("id").asLong();

        for (String type : List.of("LISTEN_CHOOSE", "MATCH_WORD_IMAGE")) {
            for (String link : new String[]{null, "broken link", "https://user:password@example.test/file"}) {
                jdbc.update("update quiz_questions set question_type = ?, audio_url = ?, image_url = ? where id = ?",
                        type, link, link, questionId);
                mockMvc.perform(api.authGet(lesson, admin))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.checklist.missing").value(contains("QUIZ")));
                mockMvc.perform(api.authPost(lesson + "/publish", admin)).andExpect(status().isBadRequest());
            }
        }

        Map<String, Object> corrected = new HashMap<>(LearningApiTestClient.quizQuestions().getFirst());
        corrected.put("questionType", "MATCH_WORD_IMAGE");
        corrected.put("imageUrl", "https://example.test/greeting.png");
        mockMvc.perform(api.jsonPut(lesson + "/questions/" + questionId, admin, corrected))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.checklist.missing").isEmpty());
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
    }

    @Test
    void aPublishedQuestionIdMapsToTheWorkingCopyOnlyUntilItsOptionsChange() throws Exception {
        String admin = api.adminToken();
        PublishedClass course = api.publishedClass(admin, "Question feedback " + uniqueSuffix());
        String lesson = ADMIN + "/lessons/" + course.lessonId();
        long questionId = api.read(lesson, admin).requiredAt("/quiz/questions/0/id").asLong();
        String question = lesson + "/questions/" + questionId;

        // A hints-only edit creates a working copy without changing the questions.
        JsonNode draft = api.okData(api.jsonPut(lesson + "/quizzes/" + course.quizId(), admin,
                Map.of("hintsAllowed", false)));
        assertThat(draft.requiredAt("/quiz/questions/0/id").asLong()).isNotEqualTo(questionId);
        Map<String, Object> edit = new HashMap<>(LearningApiTestClient.quizQuestions().getFirst());
        edit.put("options", List.of(Map.of("optionText", "你好", "correctOption", true),
                Map.of("optionText", "再见", "correctOption", false, "feedback", "Use this to say goodbye.")));
        mockMvc.perform(api.jsonPut(question, admin, edit)).andExpect(status().isOk());

        // A stale delete must not discard that feedback, even though the question text and position still match.
        mockMvc.perform(api.authDelete(question, admin))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This quiz has changed. Reload the lesson before editing its questions."));
        mockMvc.perform(api.authGet(lesson, admin))
                .andExpect(jsonPath("$.data.quiz.questions[0].options[1].feedback").value("Use this to say goodbye."));
    }

    @Test
    void aMovedQuestionKeepsItsAnswerWithoutSharingItWithADuplicate() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Repeated question " + uniqueSuffix());
        String learner = api.registerStudent(uniqueEmail("moved-question"));
        long attemptId = api.answerQuiz(learner, published.quizId(), true, "hǎo");
        JsonNode before = api.startQuiz(learner, published.quizId());
        JsonNode questions = before.required("questions");

        // Drop the fill-in. The original third question moves to second place, with a new copy in fourth.
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        long removed = questions.required(1).required("id").asLong();
        mockMvc.perform(api.authDelete(lesson + "/questions/" + removed, admin)).andExpect(status().isOk());
        Map<String, Object> duplicate = new HashMap<>(LearningApiTestClient.quizQuestions().get(2));
        duplicate.put("position", 4);
        mockMvc.perform(api.jsonPost(lesson + "/quizzes/" + published.quizId() + "/questions", admin, duplicate))
                .andExpect(status().isOk());
        api.publishLesson(admin, published.lessonId());

        JsonNode resumed = api.startQuiz(learner, published.quizId());
        assertThat(resumed.required("attemptId").asLong()).isEqualTo(attemptId);
        JsonNode moved = resumed.required("questions").required(1);
        JsonNode added = resumed.required("questions").required(3);
        assertThat(moved).isEqualTo(questions.required(2));
        assertThat(added.required("text")).isEqualTo(moved.required("text"));
        assertThat(added.required("id")).isNotEqualTo(moved.required("id"));
        assertThat(resumed.required("answers").findValues("questionId")).containsExactlyInAnyOrder(
                questions.required(0).required("id"), moved.required("id"),
                questions.required(3).required("id"), questions.required(4).required("id"));
    }

    /**
     * Editing an AI draft question checks it too, and a question added back at its old place (the Undo of a deletion)
     * takes that place again.
     */
    @Test
    void anEditedAiDraftIsCheckedAndAQuestionCanBePutBackInItsPlace() throws Exception {
        String admin = api.adminToken();
        Long classId = api.draftClass(admin, "Draft question class " + uniqueSuffix());
        Long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit 1"), "Draft questions");
        JsonNode ready = api.readyLesson(admin, lessonId);
        String lesson = ADMIN + "/lessons/" + lessonId;
        JsonNode quiz = ready.required("quiz");
        long quizId = quiz.path("id").asLong();
        JsonNode second = quiz.path("questions").get(1);
        Map<String, ?> original = LearningApiTestClient.quizQuestions().get(1);

        mockMvc.perform(api.authDelete(lesson + "/questions/" + second.path("id").asLong(), admin))
                .andExpect(status().isOk());
        Map<String, Object> putBack = new HashMap<>(original);
        putBack.put("position", 2);
        putBack.put("aiDraft", true);
        JsonNode editor = api.data(mockMvc.perform(api.jsonPost(lesson + "/quizzes/" + quizId + "/questions", admin, putBack))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.questions[1].text").value("Complete: nǐ ____ (hello)"))
                .andExpect(jsonPath("$.data.quiz.questions[1].number").value(2))
                .andExpect(jsonPath("$.data.quiz.questions[2].text").value("Which word means goodbye?"))
                .andExpect(jsonPath("$.data.quiz.questions[1].aiDraft").value(true))
                .andReturn());

        Map<String, Object> edited = new HashMap<>(original);
        edited.put("questionText", "Complete: nǐ ____ (hi)");
        edited.put("aiDraft", true);
        mockMvc.perform(api.jsonPut(lesson + "/questions/"
                        + editor.required("quiz").path("questions").get(1).path("id").asLong(), admin, edited))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.questions[1].text").value("Complete: nǐ ____ (hi)"))
                .andExpect(jsonPath("$.data.quiz.questions[1].aiDraft").value(false))
                .andExpect(jsonPath("$.data.checklist.missing").isEmpty());
    }

    /**
     * Edits of a published lesson wait in a working copy: learners keep the published lesson (and their progress) until
     * the changes are published, the changes can be discarded, and an edit undone leaves nothing to publish.
     */
    @Test
    void editsOfAPublishedLessonWaitInAWorkingCopy() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Working copy " + uniqueSuffix(), "Greetings");
        String studentToken = api.registerStudent(uniqueEmail("working-copy-student"));
        api.join(studentToken, published.classId());
        String studentLesson = STUDENT + "/lessons/" + published.lessonId();
        JsonNode original = api.read(studentLesson, studentToken);
        long flashcardsId = original.requiredAt("/activities/0/id").asLong();
        long videoId = original.requiredAt("/video/id").asLong();
        assertThat(original.at("/video/sourceVideoId").isMissingNode()).isTrue();
        mockMvc.perform(api.playCurrent(STUDENT + "/activities/FLASHCARDS/" + flashcardsId + "/complete", studentToken, null))
                .andExpect(status().isOk());
        String lesson = ADMIN + "/lessons/" + published.lessonId();

        Map<String, Object> twoPhrases = Map.of(
                "title", "Greetings",
                "keyPhrases", List.of(
                        Map.of("chinese", "你好", "pinyin", "nǐ hǎo", "meaning", "hello"),
                        Map.of("chinese", "再见", "pinyin", "zàijiàn", "meaning", "goodbye")));
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, twoPhrases))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PUBLISHED"))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true))
                .andExpect(jsonPath("$.data.video.sourceVideoId").value(videoId))
                .andExpect(jsonPath("$.data.keyPhrases.length()").value(2));
        mockMvc.perform(api.authGet(ADMIN + "/classes/" + published.classId(), admin))
                .andExpect(jsonPath("$.data.units[0].lessons[0].hasUnpublishedChanges").value(true));
        mockMvc.perform(api.authGet(studentLesson, studentToken))
                .andExpect(jsonPath("$.data.keyPhrases.length()").value(1));

        // Published: applied in place, so the lesson keeps its id and the learner keeps their progress.
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(false));
        JsonNode liveLesson = api.data(mockMvc.perform(api.authGet(studentLesson, studentToken))
                .andExpect(jsonPath("$.data.keyPhrases.length()").value(2))
                .andExpect(jsonPath("$.data.activities[0].id").value(flashcardsId))
                .andExpect(jsonPath("$.data.activities[0].done").value(true))
                .andExpect(jsonPath("$.data.stepsDone").value(1))
                .andReturn());
        String publishedVideo = liveLesson.path("video").path("streamPath").asString();
        long liveUpload = classContent.video(published.lessonId()).orElseThrow().getUploadedFile().getId();
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("There are no unpublished changes to publish."));
        // Publishing the changes of a published lesson is "Lesson edited"; saving them was not audited.
        assertThat(auditActionsAbout("Lesson", published.lessonId()))
                .containsExactlyInAnyOrder("ADMIN_LESSON_PUBLISH", "ADMIN_LESSON_EDIT");

        // Discarded: learners never saw the changes.
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, content("Greetings to throw away")))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true));
        api.uploadLessonVideo(admin, published.lessonId(), "Working copy video");
        long draftId = lessonRepository.findByRevisionOfId(published.lessonId()).orElseThrow().getId();
        long draftUpload = classContent.video(draftId).orElseThrow().getUploadedFile().getId();
        Path draftFile = recordedVideo(draftUpload);
        assertThat(draftFile).hasBinaryContent(TestUploadFixtures.minimalMp4());
        mockMvc.perform(api.authDelete(lesson + "/revision", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Changes discarded."))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(false))
                .andExpect(jsonPath("$.data.title").value("Greetings"));
        assertThat(jdbc.queryForList("select id from uploaded_files where id = ?", Long.class, draftUpload)).isEmpty();
        assertThat(draftFile).doesNotExist();
        assertThat(classContent.video(published.lessonId()).orElseThrow().getUploadedFile().getId()).isEqualTo(liveUpload);
        mockMvc.perform(api.authGet(publishedVideo, studentToken)).andExpect(status().isOk())
                .andExpect(MockMvcResultMatchers.content().bytes(TestUploadFixtures.minimalMp4()));
        mockMvc.perform(api.authDelete(lesson + "/revision", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This lesson has no changes to discard."));

        // Replacing an unwatched published video removes the superseded video row and file on disk after publish.
        Path liveFile = recordedVideo(liveUpload);
        assertThat(liveFile).exists();
        api.uploadLessonVideo(admin, published.lessonId(), "Replaced video");
        JsonNode replacement = api.read(lesson, admin).required("video");
        long replacementId = replacement.required("id").asLong();
        assertThat(replacementId).isNotEqualTo(videoId);
        assertThat(replacement.required("sourceVideoId").asLong()).isEqualTo(replacementId);
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.video.sourceVideoId").value(replacementId))
                .andExpect(jsonPath("$.data.video.title").value("Replaced video"));
        assertThat(jdbc.queryForList("select id from uploaded_files where id = ?", Long.class, liveUpload)).isEmpty();
        assertThat(liveFile).doesNotExist();

        // An edit undone leaves nothing to publish.
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, content("Greetings changed")))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true));
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, twoPhrases))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(false));
    }

    /**
     * Moving a lesson to the other unit of its class is structure: it applies at once, also to a published lesson
     * (which is then left with nothing to publish), and the lesson goes last in that unit. Only a unit of its class is
     * taken.
     */
    @Test
    void aLessonMovedToTheOtherUnitGoesLastThereAtOnce() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Move class " + uniqueSuffix(), "Greetings");
        String classPath = ADMIN + "/classes/" + published.classId();
        long secondUnit = api.read(classPath, admin).requiredAt("/units/1/id").asLong();
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        // The lesson's own content, in the second unit.
        Map<String, Object> moved = new HashMap<>(content("Greetings"));
        moved.put("unitId", secondUnit);

        mockMvc.perform(api.jsonPut(lesson + "/content", admin, moved))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.unitId").value(secondUnit))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(false));
        mockMvc.perform(api.authGet(classPath, admin))
                .andExpect(jsonPath("$.data.units[0].lessons.length()").value(1))
                .andExpect(jsonPath("$.data.units[1].lessons.length()").value(3))
                .andExpect(jsonPath("$.data.units[1].lessons[2].id").value(published.lessonId()));
        assertThat(auditActionsAbout("Lesson", published.lessonId()))
                .containsExactlyInAnyOrder("ADMIN_LESSON_PUBLISH", "ADMIN_LESSON_EDIT");

        moved.put("unitId", api.unit(admin, api.draftClass(admin, "Other class " + uniqueSuffix()), "Unit 1"));
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, moved))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Choose a unit of this class."));
    }

    @Test
    void movingAndEditingALessonChangesItsLocationImmediatelyButKeepsTheEditPrivate() throws Exception {
        String admin = api.adminToken();
        PublishedClass course = api.publishedClass(admin, "Move and edit " + uniqueSuffix(), "Greetings");
        String student = api.registerStudent(uniqueEmail("move-and-edit"));
        api.join(student, course.classId());
        String lesson = ADMIN + "/lessons/" + course.lessonId();
        String classroom = STUDENT + "/" + course.classId();
        long secondUnit = api.read(classroom, student).requiredAt("/units/1/id").asLong();

        Map<String, Object> edit = new HashMap<>(content("Morning greetings"));
        edit.put("unitId", secondUnit);
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, edit))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.unitId").value(secondUnit))
                .andExpect(jsonPath("$.data.title").value("Morning greetings"))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true));
        mockMvc.perform(api.authGet(classroom, student))
                .andExpect(jsonPath("$.data.units[1].lessons[2].id").value(course.lessonId()))
                .andExpect(jsonPath("$.data.units[1].lessons[2].title").value("Greetings"));

        // A draft copied from the working version must open in its new unit too.
        mockMvc.perform(api.authPost(lesson + "/copy", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.unitId").value(secondUnit))
                .andExpect(jsonPath("$.data.title").value("Morning greetings"));
        mockMvc.perform(api.authDelete(lesson + "/revision", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.unitId").value(secondUnit))
                .andExpect(jsonPath("$.data.title").value("Greetings"));
    }

    @Test
    void theAnswersOfAQuestionMustAllBeDifferent() throws Exception {
        String admin = api.adminToken();
        long classId = api.draftClass(admin, "Answer labels " + uniqueSuffix());
        long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit"), "Pinyin tones");
        JsonNode editor = api.readyLesson(admin, lessonId);
        JsonNode question = editor.required("quiz").path("questions").get(0);
        long questionId = question.path("id").asLong();
        String lesson = ADMIN + "/lessons/" + lessonId;
        String questionPath = lesson + "/questions/" + questionId;
        Map<String, Object> edit = new HashMap<>(LearningApiTestClient.quizQuestions().getFirst());
        for (String duplicate : List.of("m\u200Bā", "ma\u0304")) {
            edit.put("options", List.of(Map.of("optionText", "mā", "correctOption", true),
                    Map.of("optionText", duplicate, "correctOption", false)));
            mockMvc.perform(api.jsonPut(questionPath, admin, edit))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.message").value("The answers of a question must all be different."));
        }

        edit.put("options", List.of(Map.of("optionText", "mā", "correctOption", true),
                Map.of("optionText", "mǎ", "correctOption", false)));
        mockMvc.perform(api.jsonPut(questionPath, admin, edit)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.questions[0].options[*].text").value(contains("mā", "mǎ")));
    }

    @Test
    void aRevisionKeepsOrderedItemsAndPublishesOnlyTheEditedActivity() throws Exception {
        String admin = api.adminToken();
        PublishedClass course = api.publishedClass(admin, "Ordered items " + uniqueSuffix(), "Before");
        String path = ADMIN + "/lessons/" + course.lessonId();
        JsonNode before = api.read(path, admin);
        JsonNode matching = before.path("activities").get(2);
        JsonNode originalOptions = before.required("quiz").path("questions").get(0).path("options");
        var edits = Map.of("type", "MATCHING", "title", matching.get("title").asString(), "pairs", List.of(
                Map.of("chinese", "晚", "pinyin", "wǎn", "meaning", "late"),
                Map.of("chinese", "早", "pinyin", "zǎo", "meaning", "early")));
        JsonNode draft = api.data(mockMvc.perform(api.jsonPut(
                        path + "/activities/MATCHING/" + matching.get("id").asLong(), admin, edits))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true))
                .andReturn());
        JsonNode options = draft.requiredAt("/quiz/questions/0/options");
        assertThat(options).isNotEmpty().hasSize(originalOptions.size());
        for (int i = 0; i < originalOptions.size(); i++) {
            JsonNode copy = options.get(i);
            assertThat(copy.get("id")).isNotEqualTo(originalOptions.get(i).get("id"));
            for (String field : List.of("text", "correct", "feedback")) {
                assertThat(copy.get(field)).isEqualTo(originalOptions.get(i).get(field));
            }
        }
        JsonNode published = api.data(mockMvc.perform(api.authPost(path + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.activities[2].pairs[*].meaning").value(contains("late", "early")))
                .andReturn());
        assertThat(published.required("quiz")).isEqualTo(before.required("quiz"));
        assertThat(published.get("keyPhrases")).isEqualTo(before.get("keyPhrases"));
        assertThat(published.at("/activities/2/id")).isEqualTo(matching.get("id"));
    }

    /** Tracing has no item rows: a change of its characters is found, undone and published on the activity itself. */
    @Test
    void aRevisedTracingActivityIsPublishedUnderItsOwnId() throws Exception {
        String admin = api.adminToken();
        PublishedClass course = api.publishedClass(admin, "Revised tracing " + uniqueSuffix());
        String path = ADMIN + "/lessons/" + course.lessonId();
        long tracingId = api.read(path, admin).requiredAt("/activities/1/id").asLong();
        for (String meaning : List.of("you (one person)", "you", "you (one person)")) {
            mockMvc.perform(api.jsonPut(path + "/activities/TRACING/" + tracingId, admin, Map.of(
                            "type", "TRACING", "title", "Trace 你",
                            "characters", List.of(Map.of("character", "你", "pinyin", "nǐ", "meaning", meaning)))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(!meaning.equals("you")));
        }
        mockMvc.perform(api.authPost(path + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.activities[1].id").value(tracingId))
                .andExpect(jsonPath("$.data.activities[1].characters[0].meaning").value("you (one person)"));
    }

    /**
     * A new lesson goes last. "Move earlier" puts it where it is taught, at once for the learners, for example a corrected
     * copy of a lesson whose quiz is locked. It also tells whoever joined that there is one more lesson.
     */
    @Test
    void aNewLessonOfALiveClassIsAnnouncedAndCanMoveEarlierInItsUnit() throws Exception {
        String admin = api.adminToken();
        String classTitle = "Order class " + uniqueSuffix();
        PublishedClass published = api.publishedClass(admin, classTitle, "Greetings");
        String email = uniqueEmail("order-student");
        String student = api.registerStudent(email);
        api.join(student, published.classId());
        long added = api.publishedLesson(admin, published.unitId(), "Corrected greetings").required("lessonId").asLong();
        assertThat(notificationsOf(email)).singleElement().satisfies(notification -> {
            assertThat(notification.getTitle()).isEqualTo("New lesson");
            assertThat(notification.getMessage()).isEqualTo("“Corrected greetings” was added to " + classTitle + ".");
            assertThat(notification.getTargetPath()).isEqualTo("/student/classes/" + published.classId() + "/lessons/" + added);
        });

        String classPath = ADMIN + "/classes/" + published.classId();
        String stale = api.read(classPath, admin).required("updatedAt").asString();
        String move = ADMIN + "/lessons/" + added + "/move-earlier";
        String version = api.data(mockMvc.perform(api.authPost(move, admin).param("expectedUpdatedAt", stale))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.units[0].lessons[1].id").value(added))
                .andReturn()).path("updatedAt").asString();
        mockMvc.perform(api.authPost(move, admin).param("expectedUpdatedAt", stale)).andExpect(status().isConflict());
        mockMvc.perform(api.authPost(move, admin).param("expectedUpdatedAt", version))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.units[0].lessons[0].id").value(added))
                .andExpect(jsonPath("$.data.units[0].lessons[1].id").value(published.lessonId()));
        mockMvc.perform(api.authPost(move, admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This lesson is already the first of its unit."));
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), student))
                .andExpect(jsonPath("$.data.nextStep.lessonId").value(added));
    }

    /** The admin sees whether anyone uses the class, and how many an archive concerns. */
    @Test
    void theClassPageCountsTheLearnersInTheClass() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Counted learners " + uniqueSuffix());
        String classPath = ADMIN + "/classes/" + published.classId();
        mockMvc.perform(api.authGet(classPath, admin)).andExpect(jsonPath("$.data.learnersJoined").value(0));
        String student = api.registerStudent(uniqueEmail("counted-learner"));
        api.join(student, published.classId());
        api.join(api.registerStudent(uniqueEmail("counted-other")), published.classId());
        mockMvc.perform(api.authGet(classPath, admin)).andExpect(jsonPath("$.data.learnersJoined").value(2));
        mockMvc.perform(api.authPost(STUDENT + "/" + published.classId() + "/leave", student)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(classPath, admin)).andExpect(jsonPath("$.data.learnersJoined").value(1));
    }

    /** A notice about a lesson that was taken back leads nowhere, so the learners who have not read it lose it. */
    @Test
    void archivingALessonWithdrawsItsUnreadNotices() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Withdrawn notice " + uniqueSuffix());
        String email = uniqueEmail("withdrawn-notice");
        api.join(api.registerStudent(email), published.classId());
        long added = api.publishedLesson(admin, published.unitId(), "Published by mistake").required("lessonId").asLong();
        assertThat(notificationsOf(email)).hasSize(1);
        String classPath = ADMIN + "/classes/" + published.classId();
        String before = api.read(classPath, admin).required("updatedAt").asString();
        String archived = api.okData(api.authPost(ADMIN + "/lessons/" + added + "/archive", admin))
                .required("updatedAt").asString();
        assertThat(notificationsOf(email)).isEmpty();
        // The answer names the version that was saved, for the Undo, and the class has a new one too.
        mockMvc.perform(api.authGet(classPath, admin)).andExpect(jsonPath("$.data.updatedAt").value(not(before)));
        mockMvc.perform(api.authPost(ADMIN + "/lessons/" + added + "/restore", admin).param("expectedUpdatedAt", archived))
                .andExpect(status().isOk());
    }

    /** A restored lesson reopens a class that was complete: those learners are told, unless they knew the lesson already. */
    @Test
    void restoringALessonTellsTheLearnersWhoseClassWasComplete() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Restored lesson " + uniqueSuffix());
        String finished = memberOf(published, "restored-finished");
        String informed = memberOf(published, "restored-informed");
        String finishedAll = memberOf(published, "restored-finished-all");
        String learning = memberOf(published, "restored-learning");
        for (String email : List.of(finished, informed, finishedAll)) {
            finishPublishedLessons(email, published.classId());
        }
        long added = api.publishedLesson(admin, published.unitId(), "Archived by mistake").required("lessonId").asLong();
        markOnlyNotificationRead(informed);
        finishPublishedLessons(finishedAll, published.classId());

        String lesson = ADMIN + "/lessons/" + added;
        mockMvc.perform(api.authPost(lesson + "/archive", admin)).andExpect(status().isOk());
        assertThat(notificationsOf(finished)).isEmpty();
        mockMvc.perform(api.authPost(lesson + "/restore", admin)).andExpect(status().isOk());
        assertThat(notificationsOf(finished)).singleElement().satisfies(notification -> {
            assertThat(notification.getTitle()).isEqualTo("New lesson");
            assertThat(notification.getTargetPath()).isEqualTo("/student/classes/" + published.classId() + "/lessons/" + added);
        });
        assertThat(notificationsOf(informed)).hasSize(1);
        assertThat(notificationsOf(finishedAll)).isEmpty();
        assertThat(notificationsOf(learning)).isEmpty();
    }

    private String memberOf(PublishedClass published, String label) throws Exception {
        String email = uniqueEmail(label);
        api.join(api.registerStudent(email), published.classId());
        return email;
    }

    private void finishPublishedLessons(String email, Long classId) {
        jdbc.update("""
                insert ignore into lesson_progress
                    (student_id, lesson_id, version, completed, completed_at, last_accessed_at, created_at, updated_at)
                select ?, l.id, 0, 1, now(6), now(6), now(6), now(6)
                from lessons l join learning_modules m on m.id = l.module_id
                where m.course_package_id = ? and l.content_status = 'PUBLISHED' and l.revision_of_lesson_id is null
                """, studentProfile(email).getId(), classId);
    }

    /** A live class takes 6 published lessons: the editor of one more says so before the admin has written it. */
    @Test
    void aLessonOfAFullClassWaitsUntilAnotherIsArchived() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Full class " + uniqueSuffix());
        long waiting = api.draftLesson(admin, published.unitId(), "One more");
        String path = ADMIN + "/lessons/" + waiting;
        mockMvc.perform(api.authGet(path, admin)).andExpect(jsonPath("$.data.classFull").value(false));
        // The class went live with 4 lessons.
        api.publishedLesson(admin, published.unitId(), "Lesson 5");
        api.publishedLesson(admin, published.unitId(), "Lesson 6");
        api.readyLesson(admin, waiting);
        mockMvc.perform(api.authGet(path, admin)).andExpect(jsonPath("$.data.classFull").value(true));
        // It is no news for a lesson that is live already.
        mockMvc.perform(api.authGet(ADMIN + "/lessons/" + published.lessonId(), admin))
                .andExpect(jsonPath("$.data.classFull").value(false));
        mockMvc.perform(api.authPost(path + "/publish", admin))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("A published class can have at most 6 published lessons."));

        mockMvc.perform(api.authPost(ADMIN + "/lessons/" + published.lessonId() + "/archive", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(path, admin)).andExpect(jsonPath("$.data.classFull").value(false));
        mockMvc.perform(api.authPost(path + "/publish", admin)).andExpect(status().isOk());
    }

    /** The admin can watch the recording of the version the editor shows, before learners see it and while it is archived. */
    @Test
    void anAdminWatchesTheRecordingOfTheVersionInTheEditor() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Watched video " + uniqueSuffix());
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        String live = streamPath(admin, lesson);
        mockMvc.perform(api.authGet(live, admin)).andExpect(status().isOk())
                .andExpect(MockMvcResultMatchers.content().bytes(TestUploadFixtures.minimalMp4()));

        api.uploadLessonVideo(admin, published.lessonId(), "Replacement");
        String replacement = streamPath(admin, lesson);
        assertThat(replacement).isNotEqualTo(live);
        mockMvc.perform(api.authGet(replacement, admin)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(live, admin)).andExpect(status().isNotFound());
        mockMvc.perform(api.authPost(lesson + "/archive", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(replacement, admin)).andExpect(status().isOk());
    }

    private String streamPath(String admin, String lesson) throws Exception {
        return api.data(mockMvc.perform(api.authGet(lesson, admin))
                .andExpect(jsonPath("$.data.video.externalUrl").doesNotExist()).andReturn())
                .required("video").required("streamPath").asString();
    }

    /** Once learners have submitted the quiz, its questions stay as they are; the hint switch still changes. */
    @Test
    void submittedAttemptsLockTheQuestionsButNotTheHintSwitch() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Locked quiz " + uniqueSuffix());
        String email = uniqueEmail("locked-quiz-student");
        String studentToken = api.registerStudent(email);
        api.submitQuiz(studentToken, published.quizId(), true, "hǎo");
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        JsonNode questions = api.data(mockMvc.perform(api.authGet(lesson, admin))
                .andExpect(jsonPath("$.data.quiz.questionsLocked").value(true))
                .andReturn()).required("quiz").path("questions");
        String locked = "Quiz questions cannot be changed after learners have submitted attempts.";

        String firstQuestion = lesson + "/questions/" + questions.get(0).path("id").asLong();
        mockMvc.perform(api.authDelete(firstQuestion, admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(locked));
        mockMvc.perform(api.jsonPut(firstQuestion, admin, LearningApiTestClient.quizQuestions().get(0)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(locked));

        mockMvc.perform(api.jsonPut(lesson + "/quizzes/" + published.quizId(), admin, Map.of("hintsAllowed", false)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.hintsAllowed").value(false))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true));
        long matchingId = api.read(STUDENT + "/lessons/" + published.lessonId(), studentToken)
                .requiredAt("/activities/2/id").asLong();
        String matching = STUDENT + "/activities/matching/" + matchingId;
        mockMvc.perform(api.authGet(matching, studentToken)).andExpect(jsonPath("$.data.hintsAllowed").value(true));
        mockMvc.perform(api.authPost(lesson + "/publish", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(matching, studentToken)).andExpect(jsonPath("$.data.hintsAllowed").value(false));
        // A setting is no new content: the learners are not sent to look for any.
        assertThat(notificationsOf(email)).noneMatch(notification -> "Lesson updated".equals(notification.getTitle()));
    }

    /**
     * A wrong answer in a quiz that learners have taken is corrected in a copy of the lesson, which has everything but the
     * lock and takes the lesson's place. Editors open on the unit's other lessons are not disturbed.
     */
    @Test
    void aLockedQuizIsCorrectedInACopyOfTheLesson() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Copied lesson " + uniqueSuffix());
        String student = api.registerStudent(uniqueEmail("copied-lesson-student"));
        api.submitQuiz(student, published.quizId(), true, "hǎo");
        String classPath = ADMIN + "/classes/" + published.classId();
        String original = ADMIN + "/lessons/" + published.lessonId();
        JsonNode before = api.read(original, admin);
        long nextId = api.read(classPath, admin).requiredAt("/units/0/lessons/1/id").asLong();
        JsonNode openEditor = api.read(ADMIN + "/lessons/" + nextId, admin);

        String operation = UUID.randomUUID().toString();
        JsonNode copy = api.data(mockMvc.perform(api.authPost(original + "/copy", admin).param("operationId", operation))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("DRAFT"))
                .andExpect(jsonPath("$.data.quiz.questionsLocked").value(false))
                .andReturn());
        long copyId = copy.path("lessonId").asLong();
        assertThat(copy.path("title")).isEqualTo(before.path("title"));
        assertThat(copy.path("keyPhrases")).isEqualTo(before.path("keyPhrases"));
        assertThat(copy.at("/video/title")).isEqualTo(before.at("/video/title"));
        assertThat(copy.path("checklist")).isEqualTo(before.path("checklist"));
        assertThat(copy.at("/activities/2/pairs")).isEqualTo(before.at("/activities/2/pairs"));
        assertThat(copy.at("/quiz/questions").size()).isEqualTo(5);
        assertThat(copy.at("/quiz/questions/0/id")).isNotEqualTo(before.at("/quiz/questions/0/id"));
        // A repeated request after a lost response opens the same copy.
        mockMvc.perform(api.authPost(original + "/copy", admin).param("operationId", operation))
                .andExpect(jsonPath("$.data.lessonId").value(copyId));
        mockMvc.perform(api.authGet(classPath, admin))
                .andExpect(jsonPath("$.data.units[0].lessons[*].id")
                        .value(contains(published.lessonId().intValue(), (int) copyId, (int) nextId)));
        mockMvc.perform(api.jsonPut(ADMIN + "/lessons/" + nextId + "/content", admin, Map.of(
                        "title", "Saved from an open editor", "keyPhrases", openEditor.path("keyPhrases")))
                        .param("expectedUpdatedAt", openEditor.path("updatedAt").asString()))
                .andExpect(status().isOk());

        String copyPath = ADMIN + "/lessons/" + copyId;
        Map<String, Object> corrected = new HashMap<>(LearningApiTestClient.quizQuestions().get(0));
        corrected.put("questionText", "The corrected question");
        mockMvc.perform(api.jsonPut(copyPath + "/questions/" + copy.at("/quiz/questions/0/id").asLong(), admin, corrected))
                .andExpect(status().isOk());
        mockMvc.perform(api.authPost(copyPath + "/publish", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(original + "/archive", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), student))
                .andExpect(jsonPath("$.data.nextStep.lessonId").value(copyId))
                .andExpect(jsonPath("$.data.units[0].lessons[0].available").value(false))
                .andExpect(jsonPath("$.data.units[0].lessons[0].hasResults").value(true));
    }

    /** Withdrawing a whole unit leaves the other one with the number the admin and the learners know it by. */
    @Test
    void theUnitsOfAClassKeepTheirNumbersWhileOneIsWithdrawn() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Numbered units " + uniqueSuffix());
        String student = api.registerStudent(uniqueEmail("numbered-units-student"));
        api.join(student, published.classId());
        for (JsonNode lesson : api.read(ADMIN + "/classes/" + published.classId(), admin).requiredAt("/units/0/lessons")) {
            mockMvc.perform(api.authPost(ADMIN + "/lessons/" + lesson.path("id").asLong() + "/archive", admin))
                    .andExpect(status().isOk());
        }
        mockMvc.perform(get("/api/v1/public/classes/" + published.classId()))
                .andExpect(jsonPath("$.data.units.length()").value(1))
                .andExpect(jsonPath("$.data.units[0].number").value(2));
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), student))
                .andExpect(jsonPath("$.data.units.length()").value(1))
                .andExpect(jsonPath("$.data.units[0].number").value(2));
    }

    /**
     * A working copy whose only edits are to questions that learners have since locked has nothing left to publish: the
     * class page agrees with the lesson editor instead of flagging changes the editor no longer offers to publish.
     */
    @Test
    void lockedQuestionEditsLeaveNoUnpublishedChangesOnTheClassPage() throws Exception {
        String admin = api.adminToken();
        String title = "Stale copy " + uniqueSuffix();
        PublishedClass published = api.publishedClass(admin, title);
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        String classPath = ADMIN + "/classes/" + published.classId();
        // The Classes list says the same as the class page: an edit that waits is found without opening every class.
        ResultMatcher waits = jsonPath("$.data.items[?(@.hasUnpublishedChanges == true)].id").value(contains(published.lessonId().intValue()));
        ResultMatcher nothingWaits = jsonPath("$.data.items[?(@.hasUnpublishedChanges == true)]").isEmpty();
        MockHttpServletRequestBuilder list = api.authGet(ADMIN + "/classes", admin).param("keyword", title);
        mockMvc.perform(list).andExpect(nothingWaits);
        long questionId = api.read(lesson, admin).requiredAt("/quiz/questions/0/id").asLong();
        Map<String, Object> edit = new HashMap<>(LearningApiTestClient.quizQuestions().get(0));
        edit.put("questionText", "An edited question " + uniqueSuffix());
        JsonNode edited = api.okData(api.jsonPut(lesson + "/questions/" + questionId, admin, edit));
        assertThat(edited.required("hasUnpublishedChanges").asBoolean()).isTrue();
        mockMvc.perform(api.authGet(classPath, admin))
                .andExpect(jsonPath("$.data.units[0].lessons[0].updatedAt").value(edited.required("updatedAt").asString()))
                .andExpect(jsonPath("$.data.units[0].lessons[0].hasUnpublishedChanges").value(true));
        // The list dates the lesson by that edit, as its editor does.
        mockMvc.perform(list).andExpect(waits)
                .andExpect(jsonPath("$.data.items[?(@.hasUnpublishedChanges == true)].updatedAt")
                        .value(contains(edited.required("updatedAt").asString())));

        // A learner submits the published quiz: its questions are locked, so the edit can no longer be published.
        String studentToken = api.registerStudent(uniqueEmail("stale-copy-student"));
        api.submitQuiz(studentToken, published.quizId(), true, "hǎo");

        mockMvc.perform(api.authGet(lesson, admin))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(false))
                .andExpect(jsonPath("$.data.quiz.correctionsWaiting").value(true));
        mockMvc.perform(api.authGet(classPath, admin))
                .andExpect(jsonPath("$.data.units[0].lessons[0].hasUnpublishedChanges").value(false));
        mockMvc.perform(list).andExpect(nothingWaits);
    }

    /**
     * A question corrected before anyone took the quiz, and overtaken by the first learner who did: whatever is saved or
     * published after that keeps the correction, and the copy that is meant to correct the lesson has it.
     */
    @Test
    void aCorrectionThatLearnersOvertookWaitsForTheCopyOfTheLesson() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Overtaken correction " + uniqueSuffix());
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        String corrected = "A corrected question " + uniqueSuffix();
        JsonNode before = api.read(lesson, admin);
        Map<String, Object> edit = new HashMap<>(LearningApiTestClient.quizQuestions().get(0));
        edit.put("questionText", corrected);
        long quizId = api.data(mockMvc.perform(api.jsonPut(
                        lesson + "/questions/" + before.at("/quiz/questions/0/id").asLong(), admin, edit))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.correctionsWaiting").value(false)).andReturn()).at("/quiz/id").asLong();
        api.submitQuiz(api.registerStudent(uniqueEmail("overtaken-correction")), published.quizId(), true, "hǎo");

        // An unrelated setting changed and changed back leaves nothing to publish, but not nothing.
        for (boolean hints : List.of(false, true)) {
            mockMvc.perform(api.jsonPut(lesson + "/quizzes/" + quizId, admin, Map.of("hintsAllowed", hints)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(!hints))
                    .andExpect(jsonPath("$.data.quiz.correctionsWaiting").value(true));
        }
        // The other changes go live, a new video among them. The learners' question stays as they answered it.
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, Map.of(
                        "title", "Renamed lesson", "keyPhrases", before.path("keyPhrases"))))
                .andExpect(status().isOk());
        api.uploadLessonVideo(admin, published.lessonId(), "Replacement");
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.title").value("Renamed lesson"))
                .andExpect(jsonPath("$.data.video.title").value("Replacement"))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(false))
                .andExpect(jsonPath("$.data.checklist.missing").isEmpty())
                .andExpect(jsonPath("$.data.quiz.correctionsWaiting").value(true))
                .andExpect(jsonPath("$.data.quiz.questions[0].text").value(before.at("/quiz/questions/0/text").asString()));

        // The copy takes the correction over, once.
        mockMvc.perform(api.authPost(lesson + "/copy", admin).param("operationId", UUID.randomUUID().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.title").value("Renamed lesson"))
                .andExpect(jsonPath("$.data.video.title").value("Replacement"))
                .andExpect(jsonPath("$.data.quiz.questionsLocked").value(false))
                .andExpect(jsonPath("$.data.quiz.questions[0].text").value(corrected))
                .andExpect(jsonPath("$.data.quiz.questions.length()").value(5));
        mockMvc.perform(api.authGet(lesson, admin))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(false))
                .andExpect(jsonPath("$.data.quiz.correctionsWaiting").value(false));
    }

    @Test
    void aNewActivityStaysInTheWorkingCopyEvenWhenAnotherTypeHasTheSameId() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "New activity " + uniqueSuffix());
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        // An older lesson without tracing. The two tables allocate activity ids independently.
        jdbc.update("delete from tracing_exercises where lesson_id = ?", published.lessonId());
        Long sharedId = jdbc.queryForObject("""
                select greatest((select max(id) from flashcards), (select max(id) from tracing_exercises)) + 1
                """, Long.class);
        jdbc.update("update flashcards set id = ? where lesson_id = ?", sharedId, published.lessonId());
        JsonNode editor = api.okData(api.jsonPost(lesson + "/activities", admin, Map.of(
                "type", "TRACING", "title", "Trace 你",
                "characters", List.of(Map.of("character", "你", "pinyin", "nǐ", "meaning", "you")))));
        jdbc.update("update tracing_exercises set id = ? where id = ?", sharedId, editor.requiredAt("/activities/1/id").asLong());
        mockMvc.perform(api.authDelete(lesson + "/questions/" + editor.requiredAt("/quiz/questions/4/id").asLong(), admin))
                .andExpect(status().isOk());
        api.submitQuiz(api.registerStudent(uniqueEmail("new-tracing")), published.quizId(), true, "hǎo");

        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.correctionsWaiting").value(true))
                .andExpect(jsonPath("$.data.activities[*].type", contains("FLASHCARDS", "TRACING", "MATCHING")));
        mockMvc.perform(api.authPost(lesson + "/copy", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.activities[1].title").value("Trace 你"))
                .andExpect(jsonPath("$.data.quiz.questions.length()").value(4));
    }

    /** With other changes still unpublished, only the correction leaves the working copy when the lesson is copied. */
    @Test
    void aCopyTakesTheOvertakenCorrectionAndLeavesTheOtherChanges() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Copied correction " + uniqueSuffix());
        // Simulate the gap left when a preceding lesson moved to the other unit.
        jdbc.update("update lessons set unit_position = unit_position + 1 where module_id = ?", published.unitId());
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        JsonNode before = api.read(lesson, admin);
        mockMvc.perform(api.authDelete(lesson + "/questions/" + before.at("/quiz/questions/4/id").asLong(), admin))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, Map.of(
                        "title", "A better title", "keyPhrases", before.path("keyPhrases"))))
                .andExpect(status().isOk());
        api.submitQuiz(api.registerStudent(uniqueEmail("copied-correction")), published.quizId(), true, "hǎo");

        mockMvc.perform(api.authPost(lesson + "/copy", admin).param("operationId", UUID.randomUUID().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.title").value("A better title"))
                .andExpect(jsonPath("$.data.quiz.questions.length()").value(4));
        assertThat(lessonRepository.findById(published.lessonId()).orElseThrow().getUnitPosition()).isOne();
        assertThat(lessonRepository.findByRevisionOfId(published.lessonId()).orElseThrow().getUnitPosition()).isOne();
        mockMvc.perform(api.authGet(lesson, admin))
                .andExpect(jsonPath("$.data.title").value("A better title"))
                .andExpect(jsonPath("$.data.hasUnpublishedChanges").value(true))
                .andExpect(jsonPath("$.data.quiz.correctionsWaiting").value(false))
                .andExpect(jsonPath("$.data.quiz.questions.length()").value(5));
        mockMvc.perform(api.authPost(lesson + "/publish", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.quiz.questions.length()").value(5));
    }

    /** An archived lesson closes for learners (they keep their progress) and is read-only until it is restored. */
    @Test
    void anArchivedLessonClosesForLearnersUntilItIsRestored() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Lesson archive " + uniqueSuffix());
        String studentToken = api.registerStudent(uniqueEmail("lesson-archive-student"));
        api.submitQuiz(studentToken, published.quizId(), true, "hǎo");
        String lesson = ADMIN + "/lessons/" + published.lessonId();
        String studentLesson = STUDENT + "/lessons/" + published.lessonId();
        long retake = api.startQuiz(studentToken, published.quizId()).required("attemptId").asLong();
        JsonNode open = api.read(studentLesson, studentToken);
        String flashcards = STUDENT + "/activities/flashcards/" + open.at("/activities/0/id").asLong();

        mockMvc.perform(api.authPost(lesson + "/archive", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ARCHIVED"))
                .andExpect(jsonPath("$.data.editable").value(false));
        mockMvc.perform(api.authPost(lesson + "/archive", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This lesson is already archived."));
        mockMvc.perform(api.authGet(studentLesson, studentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.available").value(false));
        // Whoever is in its quiz, an activity or the video at that moment is told what happened to the lesson.
        for (var request : List.of(
                api.authPost(STUDENT + "/quizzes/" + published.quizId() + "/attempts", studentToken),
                api.authGet(STUDENT + "/quiz-attempts/" + retake + "/state", studentToken),
                api.authPost(STUDENT + "/quiz-attempts/" + retake + "/submit", studentToken),
                api.authGet(flashcards, studentToken),
                api.authPost(flashcards + "/complete", studentToken),
                api.authGet(open.at("/video/streamPath").asString(), studentToken),
                api.authPost(studentLesson + "/video/watched", studentToken).param("videoId", open.at("/video/id").asString()))) {
            mockMvc.perform(request)
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.message").value("This lesson is no longer available. Your progress is kept."));
        }
        // Whoever submitted its quiz still finds the results from the class page.
        mockMvc.perform(api.authGet(STUDENT + "/" + published.classId(), studentToken))
                .andExpect(jsonPath("$.data.units[0].lessons[0].id").value(published.lessonId()))
                .andExpect(jsonPath("$.data.units[0].lessons[0].available").value(false))
                .andExpect(jsonPath("$.data.units[0].lessons[0].hasResults").value(true));
        mockMvc.perform(api.jsonPut(lesson + "/content", admin, content("Archived lesson")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Restore the lesson before you edit it."));

        mockMvc.perform(api.authPost(lesson + "/restore", admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
        mockMvc.perform(api.authPost(lesson + "/restore", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Only an archived lesson can be restored."));
        mockMvc.perform(api.authGet(studentLesson, studentToken))
                .andExpect(jsonPath("$.data.available").value(true));
        assertThat(auditActionsAbout("Lesson", published.lessonId()))
                .contains("ADMIN_LESSON_ARCHIVE", "ADMIN_LESSON_RESTORE");
    }

    @Test
    void retryingUnitAndLessonCreationKeepsTheOriginalObjects() throws Exception {
        String admin = api.adminToken();
        Long classId = api.draftClass(admin, "Retry class " + uniqueSuffix());
        String classPath = ADMIN + "/classes/" + classId;
        String unitKey = UUID.randomUUID().toString();
        var unitTitle = Map.of("title", "Tea vocabulary");
        for (int attempt = 0; attempt < 2; attempt++) {
            mockMvc.perform(api.jsonPost(classPath + "/units", admin, unitTitle).param("operationId", unitKey))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.units.length()").value(1));
        }
        long unitId = api.read(classPath, admin).requiredAt("/units/0/id").asLong();
        String lessonsPath = ADMIN + "/units/" + unitId + "/lessons";
        String lessonKey = UUID.randomUUID().toString();
        var lessonTitle = Map.of("title", "Ordering tea");
        long lessonId = api.okData(api.jsonPost(lessonsPath, admin, lessonTitle).param("operationId", lessonKey))
                .path("lessonId").asLong();
        mockMvc.perform(api.jsonPost(lessonsPath, admin, lessonTitle).param("operationId", lessonKey))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.lessonId").value(lessonId));
        mockMvc.perform(api.authGet(classPath, admin)).andExpect(jsonPath("$.data.units[0].lessons.length()").value(1));
    }

    @Test
    void repeatedLessonPartCreationsReturnTheCurrentEditorWithoutAddingAnotherRow() throws Exception {
        String admin = api.adminToken();
        Long classId = api.draftClass(admin, "Lesson part retry " + uniqueSuffix());
        Long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Fruit"), "Ordering fruit");
        String path = ADMIN + "/lessons/" + lessonId;
        String quizzes = path + "/quizzes?operationId=" + UUID.randomUUID();
        String original = api.read(path, admin).required("updatedAt").asString();
        String activities = path + "/activities?operationId=" + UUID.randomUUID();
        var quiz = Map.of("hintsAllowed", false);
        var activity = Map.of("type", "FLASHCARDS", "title", "Fruit cards", "cards", List.of());
        var created = api.okData(api.jsonPost(quizzes, admin, quiz).param("expectedUpdatedAt", original));
        long quizId = created.required("quiz").path("id").asLong();
        mockMvc.perform(api.jsonPost(activities, admin, activity)).andExpect(status().isOk());
        String questions = path + "/quizzes/" + quizId + "/questions?operationId=" + UUID.randomUUID();
        var question = LearningApiTestClient.quizQuestions().get(0);
        mockMvc.perform(api.jsonPost(questions, admin, question)).andExpect(status().isOk());

        for (var retry : List.of(api.jsonPost(quizzes, admin, quiz), api.jsonPost(activities, admin, activity),
                api.jsonPost(questions, admin, question))) {
            mockMvc.perform(retry.param("expectedUpdatedAt", original)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.activities.length()").value(1))
                    .andExpect(jsonPath("$.data.quiz.id").value(quizId))
                    .andExpect(jsonPath("$.data.quiz.questions.length()").value(1));
        }
        mockMvc.perform(api.jsonPost(questions, admin, LearningApiTestClient.quizQuestions().get(1)))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(path, admin)).andExpect(jsonPath("$.data.quiz.questions.length()").value(1));
    }

    /** The details of a published class are saved at once: learners see them straight away. */
    @Test
    void theDetailsOfAPublishedClassChangeAtOnce() throws Exception {
        String admin = api.adminToken();
        PublishedClass published = api.publishedClass(admin, "Details class " + uniqueSuffix());
        String renamed = "Renamed class " + uniqueSuffix();

        String path = ADMIN + "/classes/" + published.classId();
        String originalRevision = api.read(path, admin).required("detailsRevision").asString();
        mockMvc.perform(api.jsonPut(path, admin, details(renamed, 4)).param("expectedRevision", originalRevision))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Class details saved."))
                .andExpect(jsonPath("$.data.title").value(renamed))
                .andExpect(jsonPath("$.data.bestAfterUnit").value(4))
                .andExpect(jsonPath("$.data.category.id").value(1))
                .andExpect(jsonPath("$.data.status").value("PUBLISHED"));
        mockMvc.perform(get("/api/v1/public/classes/" + published.classId()))
                .andExpect(jsonPath("$.data.summary.title").value(renamed))
                .andExpect(jsonPath("$.data.summary.bestAfterUnit").value(4));
        String unit = "/api/v1/admin/learning-path/units/" + jdbc.queryForObject(
                "select id from learn_units where position = 4", Long.class);
        mockMvc.perform(api.authPost(unit + "/unpublish", admin)).andExpect(status().isOk());
        try {
            // Learners are not sent to a unit that left their path; the class keeps the admin's choice.
            mockMvc.perform(get("/api/v1/public/classes/" + published.classId()))
                    .andExpect(jsonPath("$.data.summary.title").value(renamed))
                    .andExpect(jsonPath("$.data.summary.bestAfterUnit").doesNotExist());
            mockMvc.perform(get("/api/v1/public/classes")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items[?(@.id == " + published.classId() + ")].title").value(renamed))
                    .andExpect(jsonPath("$.data.items[?(@.bestAfterUnit == 4)]").isEmpty());
            mockMvc.perform(api.authGet(path, admin)).andExpect(jsonPath("$.data.bestAfterUnit").value(4));
        } finally {
            mockMvc.perform(api.authPost(unit + "/publish", admin)).andExpect(status().isOk());
        }
        mockMvc.perform(get("/api/v1/public/classes/" + published.classId()))
                .andExpect(jsonPath("$.data.summary.bestAfterUnit").value(4));
        // Replaying the committed edit is safe. A changed edit from the older form cannot overwrite it.
        mockMvc.perform(api.jsonPut(path, admin, details(renamed, 4)).param("expectedRevision", originalRevision))
                .andExpect(status().isOk());
        mockMvc.perform(api.jsonPut(path, admin, details(renamed, null)).param("expectedRevision", originalRevision))
                .andExpect(status().isConflict());
        String savedRevision = api.read(path, admin).required("detailsRevision").asString();
        // The blank option clears "best after".
        mockMvc.perform(api.jsonPut(path, admin, details(renamed, null)).param("expectedRevision", savedRevision))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.bestAfterUnit").doesNotExist());
        Map<String, Object> unknownCategory = details(renamed, null);
        unknownCategory.put("categoryId", 999_999);
        mockMvc.perform(api.jsonPut(path, admin, unknownCategory))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Selected learning category does not exist."));
        // Each saved edit of a published class is audited; the edits of a draft class are not.
        assertThat(auditActionsAbout("CoursePackage", published.classId()))
                .filteredOn("ADMIN_CLASS_EDIT"::equals)
                .hasSize(2);
        Long draftId = api.draftClass(admin, "Details draft " + uniqueSuffix());
        String draftPath = ADMIN + "/classes/" + draftId;
        String draftRevision = api.read(draftPath, admin).required("detailsRevision").asString();
        mockMvc.perform(api.jsonPut(draftPath, admin, details("Draft renamed " + uniqueSuffix(), 2))
                        .param("expectedRevision", draftRevision))
                .andExpect(status().isOk());
        api.unit(admin, draftId, "Unit 1");
        assertThat(auditActionsAbout("CoursePackage", draftId)).containsExactly("ADMIN_CLASS_CREATE");
    }

    @Test
    void theClassesListFindsClassesAndLessonsByKeywordTypeAndStatus() throws Exception {
        String admin = api.adminToken();
        String marker = "List" + uniqueSuffix();
        Long classId = api.draftClass(admin, marker + " class");
        Long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit 1"), marker + " lesson");
        String list = ADMIN + "/classes?keyword=" + marker;

        mockMvc.perform(api.authGet(list, admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(2));
        mockMvc.perform(api.authGet(list + "&type=CLASS", admin))
                .andExpect(jsonPath("$.data.totalItems").value(1))
                .andExpect(jsonPath("$.data.items[0].id").value(classId))
                .andExpect(jsonPath("$.data.items[0].type").value("CLASS"))
                .andExpect(jsonPath("$.data.items[0].status").value("DRAFT"));
        mockMvc.perform(api.authGet(list + "&type=lesson&status=draft", admin))
                .andExpect(jsonPath("$.data.totalItems").value(1))
                .andExpect(jsonPath("$.data.items[0].id").value(lessonId))
                .andExpect(jsonPath("$.data.items[0].classId").value(classId))
                .andExpect(jsonPath("$.data.items[0].classTitle").value(marker + " class"));
        mockMvc.perform(api.authGet(list + "&status=PUBLISHED", admin))
                .andExpect(jsonPath("$.data.totalItems").value(0));
        mockMvc.perform(api.authGet(ADMIN + "/classes?type=UNIT", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Type must be CLASS or LESSON."));
        mockMvc.perform(api.authGet(ADMIN + "/classes?status=SUBMITTED", admin))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Status filter is not supported."));
    }

    @Test
    void pagesClassAndLessonRowsWithLiteralPinyinAndPunctuation() throws Exception {
        String admin = api.adminToken();
        String suffix = uniqueSuffix();
        long classId = api.draftClass(admin, "Mā_" + suffix);
        long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit"), "Greetings");
        api.draftClass(admin, "Ma_" + suffix);
        api.draftClass(admin, "Má_" + suffix);
        api.draftClass(admin, "MāX" + suffix);
        jdbc.update("update course_packages set updated_at = '2020-01-01' where id = ?", classId);
        jdbc.update("update lessons set updated_at = '2020-01-01' where id = ?", lessonId);

        String path = ADMIN + "/classes";
        String keyword = "mā_" + suffix;
        mockMvc.perform(api.authGet(path, admin).param("keyword", keyword).param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(2))
                .andExpect(jsonPath("$.data.items[0].id").value(classId))
                .andExpect(jsonPath("$.data.items[0].type").value("CLASS"));
        mockMvc.perform(api.authGet(path, admin).param("keyword", keyword).param("size", "1").param("page", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].id").value(lessonId))
                .andExpect(jsonPath("$.data.items[0].type").value("LESSON"));
        for (String type : List.of("CLASS", "LESSON")) {
            mockMvc.perform(api.authGet(path, admin).param("keyword", keyword).param("type", type))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalItems").value(1))
                    .andExpect(jsonPath("$.data.items[0].type").value(type))
                    .andExpect(jsonPath("$.data.items[0].id").value("CLASS".equals(type) ? classId : lessonId));
        }
        mockMvc.perform(api.authGet(path, admin).param("keyword", keyword).param("page", "2147483647"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(2))
                .andExpect(jsonPath("$.data.items").isEmpty());
    }

    /**
     * Admins author the Practice library and the class lessons: a lesson's activities stay in its lesson and are never
     * Practice sets, for the admins or the learners.
     */
    @Test
    void theActivitiesOfALessonAreNotPracticeSets() throws Exception {
        String admin = api.adminToken();
        Long classId = api.draftClass(admin, "Practice check " + uniqueSuffix());
        Long lessonId = api.draftLesson(admin, api.unit(admin, classId, "Unit 1"), "Not a practice set");
        JsonNode editor = api.readyLesson(admin, lessonId);
        api.publishLesson(admin, lessonId);
        String learner = api.registerStudent(uniqueEmail("practice-check-learner"));

        assertThat(editor.path("activities")).hasSize(3);
        for (JsonNode activity : editor.path("activities")) {
            String type = activity.path("type").asString().toLowerCase(Locale.ROOT);
            long id = activity.path("id").asLong();
            mockMvc.perform(api.authGet("/api/v1/admin/practice-sets/" + type + "/" + id, admin))
                    .andExpect(status().isNotFound());
            mockMvc.perform(api.authGet("/api/v1/students/practice/" + type + "/sets/" + id, learner))
                    .andExpect(status().isNotFound());
            mockMvc.perform(api.authGet("/api/v1/students/practice/" + type + "/sets", learner))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.sets[?(@.id == " + id + ")]").isEmpty());
        }
    }

    private Path recordedVideo(long uploadId) {
        String name = jdbc.queryForObject("select stored_file_name from uploaded_files where id = ?", String.class, uploadId);
        return Path.of(uploadProperties.getRecordedVideoDirectory(), name);
    }

    private List<String> auditActionsAbout(String targetType, Long targetId) {
        return auditEntriesAbout(targetType, targetId).stream()
                .map(AuditLog::getActionType)
                .toList();
    }

    @Test
    void retryingClassCreationReturnsTheSameDraftAndAnIndependentFormCreatesAnother() throws Exception {
        String admin = api.adminToken();
        String path = ADMIN + "/classes?operationId=";
        String first = path + UUID.randomUUID();
        var body = details("Repeatable draft " + uniqueSuffix(), null);
        Long id = api.create(first, admin, body);
        mockMvc.perform(api.jsonPost(first, admin, body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(id));
        mockMvc.perform(api.jsonPost(first, admin, details("Different request", null)))
                .andExpect(status().isConflict());
        Long independent = api.create(path + UUID.randomUUID(), admin, body);
        assertThat(independent).isNotEqualTo(id);
    }

    private static Map<String, Object> details(String title, Integer bestAfterUnit) {
        Map<String, Object> details = new HashMap<>(Map.of("title", title, "description", "A class", "categoryId", 1));
        if (bestAfterUnit != null) {
            details.put("bestAfterUnit", bestAfterUnit);
        }
        return details;
    }

    private static Map<String, Object> content(String title) {
        return Map.of("title", title,
                "keyPhrases", List.of(Map.of("chinese", "你好", "pinyin", "nǐ hǎo", "meaning", "hello")));
    }
}
