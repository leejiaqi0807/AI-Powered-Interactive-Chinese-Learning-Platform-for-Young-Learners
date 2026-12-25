package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.fromNewClient;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static com.example.aichinese.support.MailAssertions.supportReplies;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;

import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.SupportRequest;
import com.example.aichinese.entity.enums.NotificationStatus;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.SupportClosedBy;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.repository.SupportRequestRepository;
import com.example.aichinese.service.support.SupportService;
import com.example.aichinese.support.WithEmailDelivery;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.TestUploadFixtures;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * Help & support end to end: a learner's "Report a problem" and a visitor's Help page request, the admin queue, its
 * replies e-mailed to the requester, the Open / Answered / Solved flow with the 7-day auto-close, solving with or
 * without a reply and its Undo (reopen), and who may do what.
 */
@WithEmailDelivery
class SupportIntegrationTests extends ApiIntegrationTest {

    private static final String OWN = "/api/v1/users/me/support";
    private static final String ADMIN = "/api/v1/admin/support";

    @Autowired
    private SupportRequestRepository supportRequestRepository;

    @Autowired
    private JavaMailSender mailSender;

    @Autowired
    private SupportService supportService;

    @Test
    void anIncompleteStoredScreenshotIsNotDownloadedAsAValidAttachment() throws Exception {
        String token = api.registerStudent(uniqueEmail("short-screenshot"));
        byte[] screenshot = TestUploadFixtures.minimalPng();
        JsonNode created = api.data(mockMvc.perform(newRequest(token, "Screenshot download")
                        .file(new MockMultipartFile("screenshot", "screen.png", "image/png", screenshot)))
                .andExpect(status().isOk()).andReturn());
        Long requestId = supportRequestId(created.path("number").asInt());
        String admin = api.adminToken();
        JsonNode detail = api.data(mockMvc.perform(api.authGet(ADMIN + "/" + requestId, admin))
                .andExpect(status().isOk()).andReturn());
        long messageId = detail.required("messages").required(0).required("id").asLong();
        String url = ADMIN + "/attachments/" + messageId;
        Path stored = supportService.attachment(messageId).resource().getFile().toPath();
        try {
            Files.write(stored, Arrays.copyOf(screenshot, screenshot.length - 1));
            mockMvc.perform(api.authGet(url, admin))
                    .andExpect(status().isInternalServerError())
                    .andExpect(header().doesNotExist(HttpHeaders.CONTENT_DISPOSITION))
                    .andExpect(jsonPath("$.success").value(false));
            mockMvc.perform(api.authGet(url, admin).header(HttpHeaders.RANGE, "bytes=0-1"))
                    .andExpect(status().isInternalServerError())
                    .andExpect(header().doesNotExist(HttpHeaders.CONTENT_RANGE));
        } finally {
            Files.write(stored, screenshot);
        }
        mockMvc.perform(api.authGet(url, admin)).andExpect(status().isOk()).andExpect(content().bytes(screenshot));
    }

    @Test
    void aLearnerSendsARequestWithAScreenshotAndAdminsAreTold() throws Exception {
        String email = uniqueEmail("support-student");
        String token = api.registerStudent(email);
        byte[] screenshot = TestUploadFixtures.minimalPng();

        JsonNode created = api.data(mockMvc.perform(newRequest(token, "Lesson video won't play")
                        .file(new MockMultipartFile("screenshot", "screen.png", "image/png", screenshot)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.number").isNumber())
                .andExpect(jsonPath("$.data.email").value(email))
                .andExpect(jsonPath("$.data.request").doesNotExist())
                .andReturn());
        int number = created.required("number").asInt();
        Long id = supportRequestId(number);
        String adminToken = api.adminToken();

        JsonNode detail = api.data(mockMvc.perform(api.authGet(ADMIN + "/" + id, adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                .andExpect(jsonPath("$.data.request.requesterRole").value("STUDENT"))
                .andExpect(jsonPath("$.data.request.subject").value("Lesson video won't play"))
                .andExpect(jsonPath("$.data.messages[0].fromSupport").value(false))
                .andExpect(jsonPath("$.data.messages[0].attachment.fileName").value("screen.png"))
                .andReturn());
        String file = "/attachments/" + detail.requiredAt("/messages/0/id").asLong();
        String attachmentPath = ADMIN + file;
        String learnerPath = OWN + "/" + number + file;
        mockMvc.perform(api.authGet(OWN + "/" + number, token))
                .andExpect(jsonPath("$.data.messages[0].hasScreenshot").value(true))
                .andExpect(jsonPath("$.data.messages[0].attachment").doesNotExist());
        mockMvc.perform(api.authGet(learnerPath, token)).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, startsWith("attachment;")))
                .andExpect(content().bytes(screenshot));
        mockMvc.perform(api.authGet(learnerPath, api.registerStudent(uniqueEmail("other-screen"))))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.authGet(OWN + "/" + createRequest(token, "Another ticket") + file, token))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.authGet(learnerPath, adminToken)).andExpect(status().isForbidden());
        mockMvc.perform(api.authGet(attachmentPath, adminToken))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, startsWith("attachment;")))
                .andExpect(content().bytes(screenshot));
        mockMvc.perform(api.authGet(attachmentPath, adminToken).header(HttpHeaders.RANGE, "bytes=0-1"))
                .andExpect(status().isPartialContent())
                .andExpect(header().string(HttpHeaders.CONTENT_RANGE, "bytes 0-1/" + screenshot.length))
                .andExpect(content().bytes(Arrays.copyOf(screenshot, 2)));
        mockMvc.perform(api.authGet(attachmentPath, adminToken).header(HttpHeaders.RANGE, "bytes=" + screenshot.length + "-"))
                .andExpect(status().isRequestedRangeNotSatisfiable())
                .andExpect(header().string(HttpHeaders.CONTENT_RANGE, "bytes */" + screenshot.length))
                .andExpect(content().bytes(new byte[0]));
        assertThat(notificationsOf(ADMIN_EMAIL)).anyMatch(notification ->
                notification.getNotificationType() == NotificationType.SUPPORT_REQUEST
                        && "New support request".equals(notification.getTitle())
                        && id.equals(notification.getTargetId()));
        mockMvc.perform(api.authGet(OWN, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[1].number").value(number))
                .andExpect(jsonPath("$.data.items[0].requesterEmail").doesNotExist());
    }

    @Test
    void reopenInvalidatesStaleRepliesAndClosuresEvenWithTheSameLastMessage() throws Exception {
        String token = api.registerStudent(uniqueEmail("stale-reopen"));
        String admin = api.adminToken();
        int number = createRequest(token, "Reopened ticket");
        String mine = OWN + "/" + number;
        String staff = ADMIN + "/" + supportRequestId(number);
        var reply = Map.of("body", "First answer");
        mockMvc.perform(api.jsonPost(staff + "/replies", admin, reply)).andExpect(status().isOk());
        var thread = api.data(mockMvc.perform(api.authGet(mine, token)).andReturn());
        String old = thread.requiredAt("/request/updatedAt").asText();
        String last = thread.requiredAt("/messages/1/id").asText();
        mockMvc.perform(api.authPost(staff + "/solve", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(staff + "/reopen", admin)).andExpect(status().isOk());
        String follow = mine + "/replies?operationId=" + UUID.randomUUID();
        for (var action : List.of(api.jsonPost(staff + "/replies", admin, reply),
                api.authPost(mine + "/solve?operationId=" + UUID.randomUUID(), token))) {
            mockMvc.perform(action.param("expectedUpdatedAt", old).param("lastMessageId", last))
                    .andExpect(status().isConflict());
        }
        mockMvc.perform(api.supportFollowUp(follow, token, "First answer")
                        .param("expectedUpdatedAt", old).param("lastMessageId", last))
                .andExpect(status().isConflict());
        String current = api.data(mockMvc.perform(api.authGet(mine, token)).andReturn())
                .requiredAt("/request/updatedAt").asText();
        for (int attempt = 0; attempt < 2; attempt++) {
            mockMvc.perform(api.supportFollowUp(follow, token, "First answer")
                            .param("expectedUpdatedAt", current).param("lastMessageId", last))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.request.status").value("OPEN"))
                    .andExpect(jsonPath("$.data.messages.length()").value(3));
        }
    }

    @Test
    void numbersStartAt1000AndGrow() throws Exception {
        String token = api.registerStudent(uniqueEmail("support-numbers"));
        int first = createRequest(token, "First");
        int second = createRequest(token, "Second");

        assertThat(first).isGreaterThanOrEqualTo(1000);
        assertThat(second).isEqualTo(first + 1);
    }

    @Test
    void followUpRequiresTheLatestAnswerButAnAcknowledgedRetryStillReturnsTheThread() throws Exception {
        String token = api.registerStudent(uniqueEmail("stale-follow-up"));
        int number = createRequest(token, "Two staff updates");
        Long requestId = supportRequestId(number);
        String staff = ADMIN + "/" + requestId + "/replies";
        String admin = api.adminToken();
        String mine = OWN + "/" + number + "/replies?operationId=" + UUID.randomUUID() + "&lastMessageId=";
        long first = api.data(mockMvc.perform(api.jsonPost(staff, admin, Map.of("body", "First")))
                .andExpect(status().isOk()).andReturn()).path("messages").get(1).required("id").asLong();
        long latest = api.data(mockMvc.perform(api.jsonPost(staff, admin, Map.of("body", "Update")))
                .andExpect(status().isOk()).andReturn()).path("messages").get(2).required("id").asLong();
        // A clock correction between appends must not make the latest answer impossible to acknowledge.
        jdbc.update("update support_messages set created_at = created_at - interval 1 hour where id = ?", latest);
        for (var read : List.of(api.authGet(OWN + "/" + number, token), api.authGet(ADMIN + "/" + requestId, admin))) {
            mockMvc.perform(read).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.messages[2].id").value(latest));
        }
        mockMvc.perform(api.supportFollowUp(mine + first, token, "My follow-up")).andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("There are new messages. Read them before continuing."));
        for (int attempt = 0; attempt < 2; attempt++) {
            mockMvc.perform(api.supportFollowUp(mine + latest, token, "My follow-up")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                    .andExpect(jsonPath("$.data.messages.length()").value(4));
        }
    }

    @Test
    void onlyTheOwnerCanCloseAndARetryCannotCloseAReopenedThread() throws Exception {
        String token = api.registerStudent(uniqueEmail("close-mine"));
        String other = api.registerStudent(uniqueEmail("close-other"));
        String admin = api.adminToken();
        int number = createRequest(token, "Already fixed");
        String mine = OWN + "/" + number;
        String staff = ADMIN + "/" + supportRequestId(number);
        long original = api.data(mockMvc.perform(api.authGet(mine, token)).andReturn())
                .path("messages").get(0).required("id").asLong();
        String close = mine + "/solve?operationId=" + UUID.randomUUID() + "&lastMessageId=" + original;
        mockMvc.perform(api.authPost(close, other)).andExpect(status().isNotFound());
        mockMvc.perform(api.authPost(close, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("SOLVED"));
        mockMvc.perform(api.authGet(staff, admin)).andExpect(jsonPath("$.data.request.closedBy").value("REQUESTER"));
        mockMvc.perform(api.authPost(staff + "/reopen", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(close, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"));
        mockMvc.perform(api.jsonPost(staff + "/replies", admin, Map.of("body", "An update")))
                .andExpect(status().isOk());
        mockMvc.perform(api.authPost(mine + "/solve?operationId=" + UUID.randomUUID() + "&lastMessageId=" + original, token))
                .andExpect(status().isConflict());
        long latest = api.data(mockMvc.perform(api.authGet(mine, token)).andReturn())
                .path("messages").get(1).required("id").asLong();
        mockMvc.perform(api.authPost(mine + "/solve?operationId=" + UUID.randomUUID() + "&lastMessageId=" + latest, token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.request.status").value("SOLVED"))
                .andExpect(jsonPath("$.data.messages[1].body").value("An update"));
    }

    /** Support often asks for a screenshot: the answer can carry one, and only the people in the request can open it. */
    @Test
    void aFollowUpCanCarryAScreenshot() throws Exception {
        String token = api.registerStudent(uniqueEmail("follow-up-shot"));
        String admin = api.adminToken();
        int number = createRequest(token, "The page looks odd");
        String mine = OWN + "/" + number;
        Long id = supportRequestId(number);
        mockMvc.perform(api.jsonPost(ADMIN + "/" + id + "/replies", admin, Map.of("body", "Please send a screenshot.")))
                .andExpect(status().isOk());

        byte[] image = TestUploadFixtures.minimalPng();
        String send = mine + "/replies?operationId=" + UUID.randomUUID();
        for (int attempt = 0; attempt < 2; attempt++) {
            mockMvc.perform(api.supportFollowUp(send, token, "Here it is.")
                            .file(new MockMultipartFile("screenshot", "page.png", "image/png", image)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                    .andExpect(jsonPath("$.data.messages.length()").value(3))
                    .andExpect(jsonPath("$.data.messages[2].hasScreenshot").value(true));
        }
        // The same operation with another picture is another message.
        mockMvc.perform(api.supportFollowUp(send, token, "Here it is.")
                        .file(new MockMultipartFile("screenshot", "other.png", "image/png", image)))
                .andExpect(status().isConflict());
        JsonNode seen = api.data(mockMvc.perform(api.authGet(ADMIN + "/" + id, admin)).andReturn()).path("messages").get(2);
        assertThat(seen.at("/attachment/fileName").asText()).isEqualTo("page.png");
        long message = seen.required("id").asLong();
        mockMvc.perform(api.authGet(ADMIN + "/attachments/" + message, admin)).andExpect(content().bytes(image));
        mockMvc.perform(api.authGet(mine + "/attachments/" + message, token)).andExpect(content().bytes(image));
        mockMvc.perform(api.authGet(mine + "/attachments/" + message, api.registerStudent(uniqueEmail("follow-up-other"))))
                .andExpect(status().isNotFound());
    }

    /** Whoever has waited longest is answered first: only an answer ends the wait, no other change to the request. */
    @Test
    void aRequestKeepsItsPlaceInTheQueueUntilItIsAnswered() throws Exception {
        String token = api.registerStudent(uniqueEmail("queue-place"));
        String admin = api.adminToken();
        int number = createRequest(token, "Queue place first");
        createRequest(token, "Queue place second");
        Long id = supportRequestId(number);
        String staff = ADMIN + "/" + id;
        String since = queuePlace(admin, number).required("waitingSince").asText();

        // Closed by mistake and undone.
        mockMvc.perform(api.authPost(staff + "/solve", admin)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(staff + "/reopen", admin)).andExpect(status().isOk());
        assertThat(queuePlace(admin, number).required("waitingSince").asText()).isEqualTo(since);
        // A reply that did not reach them.
        doThrow(new MailSendException("Simulated unavailable mail relay")).when(mailSender).send(any(SimpleMailMessage.class));
        mockMvc.perform(api.jsonPost(staff + "/replies", admin, Map.of("body", "Which lesson is it?"))).andExpect(status().isOk());
        assertThat(queuePlace(admin, number).required("waitingSince").asText()).isEqualTo(since);
        // Something they add. The undelivered reply is not in their thread, so it cannot stand in the way.
        String mine = OWN + "/" + number;
        var thread = api.data(mockMvc.perform(api.authGet(mine, token)).andReturn());
        assertThat(thread.path("messages")).hasSize(1);
        int adminNotices = adminNotices(id).size();
        mockMvc.perform(api.supportFollowUp(mine + "/replies?operationId=" + UUID.randomUUID()
                        + "&lastMessageId=" + thread.at("/messages/0/id").asLong(), token, "It is lesson 3.")
                        .param("expectedUpdatedAt", thread.at("/request/updatedAt").asText()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                .andExpect(jsonPath("$.data.messages.length()").value(2));
        assertThat(queuePlace(admin, number).required("waitingSince").asText()).isEqualTo(since);
        assertThat(adminNotices(id)).hasSize(adminNotices);

        // An answer ends the wait; a question after it starts another one, behind the others.
        doNothing().when(mailSender).send(any(SimpleMailMessage.class));
        mockMvc.perform(api.jsonPost(staff + "/replies", admin, Map.of("body", "Please try again."))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.request.waitingSince").doesNotExist());
        mockMvc.perform(api.supportFollowUp(mine + "/replies?operationId=" + UUID.randomUUID(), token, "Still broken."))
                .andExpect(status().isOk());
        JsonNode later = queuePlace(admin, number);
        assertThat(OffsetDateTime.parse(later.required("waitingSince").asText())).isAfter(OffsetDateTime.parse(since));
        assertThat(later.required("index").asInt()).isEqualTo(1);
    }

    /** The request among this test's two in the Open tab, with its place there. */
    private JsonNode queuePlace(String admin, int number) throws Exception {
        JsonNode rows = api.data(mockMvc.perform(api.authGet(ADMIN, admin).param("status", "OPEN").param("q", "Queue place"))
                .andExpect(status().isOk()).andReturn()).at("/requests/items");
        for (int index = 0; index < rows.size(); index++) {
            if (rows.get(index).required("number").asInt() == number) {
                return ((ObjectNode) rows.get(index)).put("index", index);
            }
        }
        throw new AssertionError("Request #" + number + " is not in the Open tab.");
    }

    /** A learner who has answered or closed the request has nothing left to read: the bell must not say otherwise. */
    @Test
    void theReplyNoticeGoesWhenTheLearnerAnswersOrCloses() throws Exception {
        String email = uniqueEmail("reply-notice");
        String token = api.registerStudent(email);
        String admin = api.adminToken();
        int number = createRequest(token, "Two replies");
        String staff = ADMIN + "/" + supportRequestId(number);
        for (String reply : List.of("First part.", "Second part.")) {
            mockMvc.perform(api.jsonPost(staff + "/replies", admin, Map.of("body", reply))).andExpect(status().isOk());
        }
        assertThat(notificationsOf(email)).extracting(Notification::getTitle).containsExactly("Support replied");
        String mine = OWN + "/" + number;
        mockMvc.perform(api.supportFollowUp(mine + "/replies?operationId=" + UUID.randomUUID(), token, "Thanks!"))
                .andExpect(status().isOk());
        assertThat(notificationsOf(email)).isEmpty();

        mockMvc.perform(api.jsonPost(staff + "/replies", admin, Map.of("body", "You are welcome."))).andExpect(status().isOk());
        long last = api.data(mockMvc.perform(api.authGet(mine, token)).andReturn()).at("/messages/4/id").asLong();
        mockMvc.perform(api.authPost(mine + "/solve?operationId=" + UUID.randomUUID() + "&lastMessageId=" + last, token))
                .andExpect(status().isOk());
        assertThat(notificationsOf(email)).isEmpty();
    }

    /** The admins' bell agrees with the queue: a request that waits for nobody has no unread notice for them. */
    @Test
    void adminNoticesGoWhenTheRequestIsAnsweredOrClosed() throws Exception {
        String email = uniqueEmail("support-notices");
        String token = api.registerStudent(email);
        String admin = api.adminToken();
        int number = createRequest(token, "Notice me");
        Long id = supportRequestId(number);
        assertThat(adminNotices(id)).containsExactly("New support request");
        mockMvc.perform(api.jsonPost(ADMIN + "/" + id + "/replies", admin, Map.of("body", "Like this.")))
                .andExpect(status().isOk());
        assertThat(adminNotices(id)).isEmpty();
        assertThat(notificationsOf(email)).extracting(Notification::getTitle).contains("Support replied");

        long answer = api.data(mockMvc.perform(api.authGet(OWN + "/" + number, token)).andReturn())
                .path("messages").get(1).required("id").asLong();
        mockMvc.perform(api.supportFollowUp(OWN + "/" + number + "/replies?operationId=" + UUID.randomUUID()
                        + "&lastMessageId=" + answer, token, "It does not work."))
                .andExpect(status().isOk());
        assertThat(adminNotices(id)).containsExactly("Support follow-up");
        long latest = api.data(mockMvc.perform(api.authGet(OWN + "/" + number, token)).andReturn())
                .path("messages").get(2).required("id").asLong();
        mockMvc.perform(api.authPost(OWN + "/" + number + "/solve?operationId=" + UUID.randomUUID()
                        + "&lastMessageId=" + latest, token)).andExpect(status().isOk());
        assertThat(adminNotices(id)).isEmpty();
    }

    private List<String> adminNotices(Long requestId) {
        return notificationsOf(ADMIN_EMAIL).stream()
                .filter(notice -> notice.getNotificationType() == NotificationType.SUPPORT_REQUEST
                        && requestId.equals(notice.getTargetId()))
                .map(Notification::getTitle).toList();
    }

    @Test
    void supportRepliesByEmailToTheLearner() throws Exception {
        String email = uniqueEmail("support-flow");
        String token = api.registerStudent(email);
        int number = createRequest(token, "Lesson video won't play");
        Long id = supportRequestId(number);
        String adminToken = api.adminToken();

        List<Long> queuedIds = new ArrayList<>();
        int totalPages = 1;
        for (int page = 0; page < totalPages; page++) {
            JsonNode queue = api.data(mockMvc.perform(api.authGet(ADMIN + "?status=OPEN&page=" + page, adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.counts.OPEN").isNumber())
                    .andReturn()).path("requests");
            totalPages = queue.path("totalPages").asInt();
            for (JsonNode item : queue.path("items")) {
                queuedIds.add(item.path("id").asLong());
            }
        }
        assertThat(queuedIds).doesNotHaveDuplicates().contains(id);
        mockMvc.perform(api.jsonPost(ADMIN + "/" + id + "/replies", adminToken, Map.of("body", "Try another browser.")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.request.closesAt").exists())
                .andExpect(jsonPath("$.data.messages[1].fromSupport").value(true));

        var replies = supportReplies(mailSender, email);
        assertThat(replies).singleElement().satisfies(reply -> {
            assertThat(reply.getSubject()).isEqualTo("Re: #" + number + " Lesson video won't play");
            assertThat(reply.getText()).startsWith("Try another browser.");
        });
        assertThat(notificationsOf(email)).singleElement().satisfies(note ->
                assertThat(note.getTargetPath()).isEqualTo("/student/support?request=" + number));
        mockMvc.perform(api.authGet(OWN + "/" + number, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.messages[1].body").value("Try another browser."))
                .andExpect(jsonPath("$.data.messages[1].authorName").doesNotExist())
                .andExpect(jsonPath("$.data.messages[1].deliveryStatus").doesNotExist());
        mockMvc.perform(api.authGet("/api/v1/users/me/nav-counts", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.mistakes").isNumber())
                .andExpect(jsonPath("$.data.supportReplies").doesNotExist());
    }

    @Test
    void anAnsweredRequestClosesByItselfSevenDaysAfterTheLastSupportReply() throws Exception {
        String token = api.registerStudent(uniqueEmail("support-autoclose"));
        Long id = supportRequestId(createRequest(token, "Quiet request"));
        String adminToken = api.adminToken();
        mockMvc.perform(api.jsonPost(ADMIN + "/" + id + "/replies", adminToken, Map.of("body", "Answer")))
                .andExpect(status().isOk());

        SupportRequest request = supportRequestRepository.findById(id).orElseThrow();
        assertThat(request.getClosesAt()).isEqualTo(request.getLastSupportReplyAt().plusDays(7));
        request.setClosesAt(LocalDateTime.now().minusMinutes(1));
        supportRequestRepository.save(request);

        mockMvc.perform(api.authGet(OWN + "/" + request.getNumber(), token))
                .andExpect(jsonPath("$.data.request.status").value("SOLVED"))
                .andExpect(jsonPath("$.data.request.closesAt").doesNotExist());
        mockMvc.perform(api.supportFollowUp(OWN + "/" + request.getNumber() + "/replies?operationId=" + UUID.randomUUID(),
                token, "Too late")).andExpect(status().isConflict());
        mockMvc.perform(api.authGet(ADMIN + "/" + id, adminToken))
                .andExpect(jsonPath("$.data.request.status").value("SOLVED"))
                .andExpect(jsonPath("$.data.request.closedBy").value("AUTO"));
        SupportRequest closed = supportRequestRepository.findById(id).orElseThrow();
        assertThat(closed.getStatus()).isEqualTo(SupportRequestStatus.SOLVED);
        assertThat(closed.getClosedBy()).isEqualTo(SupportClosedBy.AUTO);
    }

    @Test
    void anOldSolveOrUndoCannotReverseALaterDecisionEvenWithoutNewMessages() throws Exception {
        String learner = api.registerStudent(uniqueEmail("support-status"));
        String path = ADMIN + "/" + supportRequestId(createRequest(learner, "Status change"));
        String admin = api.adminToken();
        String original = api.data(mockMvc.perform(api.authGet(path, admin)).andReturn())
                .required("request").required("updatedAt").asText();
        String solved = api.data(mockMvc.perform(api.authPost(path + "/solve", admin).param("expectedUpdatedAt", original))
                .andExpect(status().isOk()).andReturn()).required("request").required("updatedAt").asText();
        String reopened = api.data(mockMvc.perform(api.authPost(path + "/reopen", admin).param("expectedUpdatedAt", solved))
                .andExpect(status().isOk()).andReturn()).required("request").required("updatedAt").asText();
        mockMvc.perform(api.authPost(path + "/solve", admin).param("expectedUpdatedAt", original))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authPost(path + "/solve", admin).param("expectedUpdatedAt", reopened))
                .andExpect(status().isOk());
        mockMvc.perform(api.authPost(path + "/reopen", admin).param("expectedUpdatedAt", solved))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(path, admin)).andExpect(jsonPath("$.data.request.status").value("SOLVED"));
    }

    /** Undo returns an unanswered request to Open and an answered one to its existing reply window. */
    @Test
    void adminsSolveWithOrWithoutAReplyAndCanUndoIt() throws Exception {
        String email = uniqueEmail("support-solve");
        String token = api.registerStudent(email);
        Long unanswered = supportRequestId(createRequest(token, "Solved without a reply"));
        Long answered = supportRequestId(createRequest(token, "Solved after a reply"));
        String adminToken = api.adminToken();
        mockMvc.perform(api.jsonPost(ADMIN + "/" + answered + "/replies", adminToken, Map.of("body", "Fixed now.")))
                .andExpect(status().isOk());

        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("Only a solved request can be reopened."));
        for (Long id : List.of(unanswered, answered)) {
            mockMvc.perform(api.authPost(ADMIN + "/" + id + "/solve", adminToken))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.request.status").value("SOLVED"))
                    .andExpect(jsonPath("$.data.request.closedBy").value("SUPPORT"));
        }
        // Solving again changes nothing.
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/solve", adminToken))
                .andExpect(jsonPath("$.data.request.status").value("SOLVED"));
        // The learner who was promised a reply hears that none is coming; the answered one needs no second notice.
        int number = supportRequestRepository.findById(unanswered).orElseThrow().getNumber();
        assertThat(notificationsOf(email)).filteredOn(notice -> "Support request closed".equals(notice.getTitle()))
                .singleElement().satisfies(notice -> {
                    assertThat(notice.getMessage()).isEqualTo("Support closed request #" + number
                            + " without a new reply. Send a new request if you still need help.");
                    assertThat(notice.getTargetPath()).isEqualTo("/student/support?request=" + number);
                });

        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                .andExpect(jsonPath("$.data.request.closedBy").doesNotExist())
                .andExpect(jsonPath("$.data.request.solvedAt").doesNotExist())
                .andExpect(jsonPath("$.data.request.closesAt").doesNotExist());
        // Undone before it was read, the notice is gone too. Once it was read, another one says what changed.
        assertThat(notificationsOf(email)).extracting(Notification::getTitle)
                .doesNotContain("Support request closed", "Support request reopened");
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/solve", adminToken)).andExpect(status().isOk());
        mockMvc.perform(api.authPatch("/api/v1/notifications/read-all", token)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken)).andExpect(status().isOk());
        assertThat(notificationsOf(email)).filteredOn(notice -> "Support request reopened".equals(notice.getTitle()))
                .singleElement().satisfies(notice -> {
                    assertThat(notice.getMessage()).isEqualTo("Request #" + number
                            + " is open again. We will let you know here when support replies.");
                    assertThat(notice.getTargetPath()).isEqualTo("/student/support?request=" + number);
                });
        // Closed again before that was read, the learner is told only that, and an undo tells them it is open once more.
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/solve", adminToken)).andExpect(status().isOk());
        assertThat(notificationsOf(email)).extracting(Notification::getTitle)
                .contains("Support request closed").doesNotContain("Support request reopened");
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken)).andExpect(status().isOk());
        assertThat(notificationsOf(email)).filteredOn(notice -> notice.getNotificationStatus() == NotificationStatus.UNREAD)
                .extracting(Notification::getTitle).contains("Support request reopened")
                .doesNotContain("Support request closed");
        // Once they know that, undoing another close they have not read about changes nothing for them.
        mockMvc.perform(api.authPatch("/api/v1/notifications/read-all", token)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/solve", adminToken)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken)).andExpect(status().isOk());
        assertThat(notificationsOf(email)).noneMatch(notice -> notice.getNotificationStatus() == NotificationStatus.UNREAD
                && notice.getTitle().startsWith("Support request "));
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/solve", adminToken)).andExpect(status().isOk());
        mockMvc.perform(api.authPatch("/api/v1/notifications/read-all", token)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken)).andExpect(status().isOk());
        // The answer it announces takes its place. Closing an answered request sends no notice, so undoing that has
        // nothing to correct.
        mockMvc.perform(api.jsonPost(ADMIN + "/" + unanswered + "/replies", adminToken, Map.of("body", "Fixed too.")))
                .andExpect(status().isOk());
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/solve", adminToken)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken)).andExpect(status().isOk());
        assertThat(notificationsOf(email)).filteredOn(notice -> notice.getNotificationStatus() == NotificationStatus.UNREAD)
                .extracting(Notification::getTitle).contains("Support replied").doesNotContain("Support request reopened");
        // They have written again since the close they read about, so undoing another one is no news to them either.
        mockMvc.perform(api.authPatch("/api/v1/notifications/read-all", token)).andExpect(status().isOk());
        mockMvc.perform(api.supportFollowUp(OWN + "/" + number + "/replies?operationId=" + UUID.randomUUID(), token,
                "It happens again.")).andExpect(status().isOk());
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/solve", adminToken)).andExpect(status().isOk());
        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken))
                .andExpect(jsonPath("$.data.request.status").value("OPEN"));
        assertThat(notificationsOf(email)).noneMatch(notice -> notice.getNotificationStatus() == NotificationStatus.UNREAD
                && notice.getTitle().startsWith("Support request "));
        mockMvc.perform(api.authPost(ADMIN + "/" + answered + "/reopen", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.request.closesAt").exists());
        SupportRequest reopened = supportRequestRepository.findById(answered).orElseThrow();
        assertThat(reopened.getClosesAt()).isEqualTo(reopened.getLastSupportReplyAt().plusDays(7));
        assertThat(auditEntriesAbout("SupportRequest", answered))
                .filteredOn(entry -> "SUPPORT_REQUEST_REOPENED".equals(entry.getActionType()))
                .hasSize(1);
    }

    /** The number is what a visitor keeps, so support can find the request by it in any status. */
    @Test
    void adminsFindARequestByItsNumberSenderOrSubject() throws Exception {
        String email = uniqueEmail("support-lookup");
        String token = api.registerStudent(email);
        String subject = "Lookup_100% " + uniqueSuffix();
        Long id = supportRequestId(createRequest(token, subject));
        int number = supportRequestRepository.findById(id).orElseThrow().getNumber();
        String adminToken = api.adminToken();
        mockMvc.perform(api.authPost(ADMIN + "/" + id + "/solve", adminToken)).andExpect(status().isOk());

        for (String search : List.of("#" + number, String.valueOf(number), email.toUpperCase(Locale.ROOT), subject)) {
            mockMvc.perform(api.authGet(ADMIN, adminToken).param("status", "SOLVED").param("q", search))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.counts.OPEN").value(0))
                    .andExpect(jsonPath("$.data.counts.SOLVED").value(1))
                    .andExpect(jsonPath("$.data.requests.items[0].id").value(id));
        }
        mockMvc.perform(api.authGet(ADMIN, adminToken).param("q", "Lookup-100"))
                .andExpect(jsonPath("$.data.counts.SOLVED").value(0))
                .andExpect(jsonPath("$.data.requests.totalItems").value(0));
    }

    @Test
    void visitorsWriteThroughTheHelpPageAndAdminsSolveRequests() throws Exception {
        String email = uniqueEmail("support-visitor");
        int number = api.data(mockMvc.perform(api.jsonPost("/api/v1/public/support", null, Map.of(
                        "email", email,
                        "topic", "ACCOUNT",
                        "message", "Can't sign in after resetting my password\nThe new one fails."))
                        .with(fromNewClient()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.email").value(email))
                .andReturn()).path("number").asInt();
        Long id = supportRequestId(number);
        SupportRequest request = supportRequestRepository.findById(id).orElseThrow();
        assertThat(request.getSubject()).isEqualTo("Can't sign in after resetting my password");
        String adminToken = api.adminToken();
        String requestPath = ADMIN + "/" + id;

        mockMvc.perform(api.authGet(requestPath, adminToken))
                .andExpect(jsonPath("$.data.request.requesterRole").value("VISITOR"))
                .andExpect(jsonPath("$.data.request.requesterEmail").value(email))
                .andExpect(jsonPath("$.data.requesterUserId").doesNotExist());
        mockMvc.perform(api.jsonPost(requestPath + "/replies", adminToken, Map.of("body", "Reset again.")))
                .andExpect(status().isOk());
        mockMvc.perform(api.authPost(requestPath + "/solve", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("SOLVED"))
                .andExpect(jsonPath("$.data.request.closedBy").value("SUPPORT"));
        mockMvc.perform(api.jsonPost(requestPath + "/replies", adminToken, Map.of("body", "One more")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This request is solved. Reopen it first if you need to reply."));
        mockMvc.perform(api.jsonPost("/api/v1/public/support", null,
                        Map.of("email", "not-an-email", "topic", "OTHER", "message", "Hello"))
                        .with(fromNewClient()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.jsonPost("/api/v1/public/support", null,
                        Map.of("email", email, "topic", "OTHER", "message", "\u00a0\u2007\ufeff"))
                        .with(fromNewClient()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(api.jsonPost("/api/v1/public/support", null,
                        Map.of("email", email, "topic", "OTHER", "message", "\u200B\u202E\u00AD"))
                        .with(fromNewClient()))
                .andExpect(status().isBadRequest());
    }

    @Test
    void inboxIsScopedToTheSignedInAccountEvenWhenAVisitorUsesTheSameAddress() throws Exception {
        String email = uniqueEmail("own-requests");
        String token = api.registerStudent(email);
        String other = api.registerStudent(uniqueEmail("other-requests"));
        int number = createRequest(token, "My request");
        int anonymous = api.data(mockMvc.perform(api.jsonPost("/api/v1/public/support", null,
                Map.of("email", email, "topic", "ACCOUNT", "message", "Another request")).with(fromNewClient()))
                .andExpect(status().isOk()).andReturn()).path("number").asInt();
        mockMvc.perform(api.authGet(OWN, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(1))
                .andExpect(jsonPath("$.data.items[0].number").value(number));
        mockMvc.perform(api.authGet(OWN + "/" + anonymous, token)).andExpect(status().isNotFound());
        mockMvc.perform(api.authGet(OWN + "/" + number, other)).andExpect(status().isNotFound());
        mockMvc.perform(api.supportFollowUp(OWN + "/" + number + "/replies?operationId=" + UUID.randomUUID(),
                other, "Not mine")).andExpect(status().isNotFound());
        mockMvc.perform(api.authGet(OWN, api.adminToken())).andExpect(status().isForbidden());
    }

    @Test
    void learnersSendRequestsAndOnlyAdminsUseTheQueue() throws Exception {
        String ownerToken = api.registerStudent(uniqueEmail("support-owner"));
        int number = createRequest(ownerToken, "Private");
        Long id = supportRequestId(number);
        String adminToken = api.adminToken();

        mockMvc.perform(api.authGet(ADMIN, ownerToken)).andExpect(status().isForbidden());
        mockMvc.perform(api.authGet(ADMIN + "/" + id, ownerToken)).andExpect(status().isForbidden());
        mockMvc.perform(api.authPost(ADMIN + "/" + id + "/solve", ownerToken)).andExpect(status().isForbidden());
        mockMvc.perform(api.authPost(ADMIN + "/" + id + "/reopen", ownerToken)).andExpect(status().isForbidden());
        // Closing requires a version and an operation ID, and the learner endpoint uses public ticket numbers.
        mockMvc.perform(api.authPost(OWN + "/" + number + "/solve", ownerToken)).andExpect(status().isBadRequest());
        String solve = "/solve?lastMessageId=1&operationId=" + UUID.randomUUID();
        mockMvc.perform(api.authPost(OWN + "/" + Integer.MAX_VALUE + solve, ownerToken))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.authPost(OWN + "/" + number + solve, adminToken)).andExpect(status().isForbidden());
        mockMvc.perform(api.authGet(OWN + "/" + number, ownerToken))
                .andExpect(jsonPath("$.data.request.status").value("OPEN"));
        // An admin without the learner role only has access to the staff queue.
        mockMvc.perform(newRequest(adminToken, "From an admin")).andExpect(status().isForbidden());
    }

    @Test
    void anUnknownTopicIsRefusedWithoutJavaTypeNames() throws Exception {
        String token = api.registerStudent(uniqueEmail("support-bad-topic"));
        MockMultipartHttpServletRequestBuilder request = api.authMultipart(OWN, token);
        request.param("topic", "FOO").param("subject", "Unknown topic").param("message", "It stops after 10 seconds.");

        String body = mockMvc.perform(request)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value(
                        "The information you entered is incomplete or invalid. Please check it and try again."))
                .andReturn().getResponse().getContentAsString();

        assertThat(body).doesNotContain("java.", "SupportTopic", "convert", "com.example");

        mockMvc.perform(api.jsonPost("/api/v1/public/support", null,
                        Map.of("email", uniqueEmail("support-bad-topic"), "topic", "FOO", "message", "Unknown topic."))
                        .with(fromNewClient()))
                .andExpect(status().isBadRequest());

        // A named 0-byte screenshot upload is rejected instead of silently ignored.
        MockMultipartHttpServletRequestBuilder emptyShot = newRequest(token, "Empty screenshot test");
        emptyShot.file(new MockMultipartFile(
                "screenshot", "empty.png", "image/png", new byte[0]));
        mockMvc.perform(emptyShot).andExpect(status().isBadRequest());
    }

    @Test
    void repeatedVisitorAndScreenshotSubmissionsReturnTheOriginalTicket() throws Exception {
        String email = uniqueEmail("visitor-retry");
        UUID key = UUID.randomUUID();
        var visitor = Map.of("email", email, "topic", "OTHER", "message", "Can you help?", "operationId", key);
        int number = api.data(mockMvc.perform(api.jsonPost("/api/v1/public/support", null, visitor)
                        .with(fromNewClient())).andExpect(status().isOk()).andReturn()).path("number").asInt();
        mockMvc.perform(api.jsonPost("/api/v1/public/support", null, visitor).with(fromNewClient()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.number").value(number));
        mockMvc.perform(api.jsonPost("/api/v1/public/support", null,
                        Map.of("email", email, "topic", "OTHER", "message", "Another subject", "operationId", key))
                        .with(fromNewClient())).andExpect(status().isConflict());

        String token = api.registerStudent(uniqueEmail("screenshot-retry"));
        String uploadKey = UUID.randomUUID().toString();
        var screenshot = new MockMultipartFile("screenshot", "example.png", "image/png", TestUploadFixtures.minimalPng());
        var upload = newRequest(token, "Test upload").file(screenshot).param("operationId", uploadKey);
        int uploadNumber = api.data(mockMvc.perform(upload).andExpect(status().isOk()).andReturn()).path("number").asInt();
        mockMvc.perform(newRequest(token, "Test upload").file(screenshot).param("operationId", uploadKey))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.number").value(uploadNumber));
        byte[] different = Arrays.copyOf(TestUploadFixtures.minimalPng(), 32);
        var replaced = new MockMultipartFile("screenshot", "example.png", "image/png", different);
        mockMvc.perform(newRequest(token, "Test upload").file(replaced).param("operationId", uploadKey))
                .andExpect(status().isConflict());
        var renamed = new MockMultipartFile("screenshot", "different.png", "image/png", TestUploadFixtures.minimalPng());
        mockMvc.perform(newRequest(token, "Test upload").file(renamed).param("operationId", uploadKey))
                .andExpect(status().isConflict());
        mockMvc.perform(api.authGet(ADMIN + "/" + supportRequestId(uploadNumber), api.adminToken()))
                .andExpect(jsonPath("$.data.messages.length()").value(1))
                .andExpect(jsonPath("$.data.messages[0].attachment.fileName").value("example.png"));
    }

    @Test
    void failedDeliveryKeepsTheTicketOpenAndRetryDoesNotSendAgain() throws Exception {
        String email = uniqueEmail("reply-retry");
        String token = api.registerStudent(email);
        int number = createRequest(token, "Need help");
        long requestId = supportRequestId(number);
        String admin = api.adminToken();
        String route = ADMIN + "/" + requestId + "/replies?operationId=" + UUID.randomUUID();
        var reply = Map.of("body", "Please check your inbox.");
        doThrow(new MailSendException("Simulated unavailable mail relay")).when(mailSender).send(any(SimpleMailMessage.class));
        for (int attempt = 0; attempt < 2; attempt++) {
            mockMvc.perform(api.jsonPost(route, admin, reply))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                    .andExpect(jsonPath("$.data.request.closesAt").doesNotExist())
                    .andExpect(jsonPath("$.data.messages.length()").value(2))
                    .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("UNCONFIRMED"));
        }
        String mine = OWN + "/" + number;
        JsonNode visible = api.data(mockMvc.perform(api.authGet(mine, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.messages.length()").value(1)).andReturn()).required("messages");
        long lastVisible = visible.required(0).required("id").asLong();
        mockMvc.perform(api.authPost(mine + "/solve?operationId=" + UUID.randomUUID() + "&lastMessageId=" + lastVisible, token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("SOLVED"))
                .andExpect(jsonPath("$.data.messages.length()").value(1))
                .andExpect(jsonPath("$.data.messages[0].id").value(lastVisible));
        mockMvc.perform(api.jsonPost(route, admin, Map.of("body", "Another answer"))).andExpect(status().isConflict());
        assertThat(supportReplies(mailSender, email)).hasSize(1);
        assertThat(jdbc.queryForObject("select count(*) from audit_logs where action_type = 'SUPPORT_REPLY_SENT' and target_id = ?",
                Long.class, requestId)).isZero();
    }

    /** While mail fails, staff can put the answer in the learner's inbox; a visitor has none. */
    @Test
    void anUnconfirmedReplyCanBePublishedInTheLearnersInbox() throws Exception {
        String email = uniqueEmail("reply-publish");
        String token = api.registerStudent(email);
        int number = createRequest(token, "Need an answer");
        String admin = api.adminToken();
        String request = ADMIN + "/" + supportRequestId(number);
        doThrow(new MailSendException("Simulated unavailable mail relay")).when(mailSender).send(any(SimpleMailMessage.class));
        long replyId = api.data(mockMvc.perform(api.jsonPost(request + "/replies", admin, Map.of("body", "Open Account.")))
                .andExpect(jsonPath("$.data.readsInbox").value(true)).andReturn()).at("/messages/1/id").asLong();
        String publish = request + "/replies/" + replyId + "/publish";
        mockMvc.perform(api.authPost(publish, token)).andExpect(status().isForbidden());
        mockMvc.perform(api.authPost(request + "/replies/" + (replyId - 1) + "/publish", admin)).andExpect(status().isNotFound());

        // A second attempt replaces the first: only the last reply can be published, or the learner would read it twice.
        long secondId = api.data(mockMvc.perform(api.jsonPost(request + "/replies", admin, Map.of("body", "Open Account.")))
                .andReturn()).at("/messages/2/id").asLong();
        mockMvc.perform(api.authPost(publish, admin)).andExpect(status().isConflict());
        String publishLast = request + "/replies/" + secondId + "/publish";
        for (int attempt = 0; attempt < 2; attempt++) {
            mockMvc.perform(api.authPost(publishLast, admin))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                    .andExpect(jsonPath("$.data.messages[2].deliveryStatus").value("IN_APP"));
        }
        mockMvc.perform(api.authGet(OWN + "/" + number, token))
                .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.messages.length()").value(2))
                .andExpect(jsonPath("$.data.messages[1].body").value("Open Account."));
        assertThat(notificationsOf(email)).extracting(Notification::getTitle).containsExactly("Support replied");
        mockMvc.perform(api.supportFollowUp(OWN + "/" + number + "/replies?operationId=" + UUID.randomUUID(), token,
                        "It worked."))
                .andExpect(status().isOk());

        int visitorNumber = api.data(mockMvc.perform(api.jsonPost("/api/v1/public/support", null,
                        Map.of("email", uniqueEmail("visitor-publish"), "topic", "OTHER", "message", "Hello"))
                        .with(fromNewClient())).andReturn()).path("number").asInt();
        String visitor = ADMIN + "/" + supportRequestId(visitorNumber);
        long visitorReply = api.data(mockMvc.perform(api.jsonPost(visitor + "/replies", admin, Map.of("body", "Hi")))
                .andExpect(jsonPath("$.data.readsInbox").value(false)).andReturn()).at("/messages/1/id").asLong();
        mockMvc.perform(api.authPost(visitor + "/replies/" + visitorReply + "/publish", admin))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("This requester can't open Support. Send the reply by email."));
    }

    /**
     * A reply is stored PENDING (support's messages always carry a delivery status) before its e-mail is sent, and
     * ACCEPTED once the transport takes it.
     */
    @Test
    void aReplyIsStoredPendingWhileItsEmailIsSentThenAccepted() throws Exception {
        String email = uniqueEmail("reply-status");
        String token = api.registerStudent(email);
        long requestId = supportRequestId(createRequest(token, "Delivery status"));
        String replies = "select delivery_status from support_messages where request_id = ? and from_support = 1";
        List<String> whileSending = new ArrayList<>();
        doAnswer(invocation -> {
            SimpleMailMessage mail = invocation.getArgument(0);
            if (mail.getSubject().startsWith("Re: #")) {
                whileSending.addAll(jdbc.queryForList(replies, String.class, requestId));
            }
            return null;
        }).when(mailSender).send(any(SimpleMailMessage.class));

        mockMvc.perform(api.jsonPost(ADMIN + "/" + requestId + "/replies", api.adminToken(),
                        Map.of("body", "Please try another browser.")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("ACCEPTED"));

        assertThat(whileSending).containsExactly("PENDING");
        assertThat(jdbc.queryForList(replies, String.class, requestId)).containsExactly("ACCEPTED");
        assertThat(jdbc.queryForList("select delivery_status from support_messages where request_id = ? and"
                + " from_support = 0", String.class, requestId)).containsExactly((String) null);
        assertThat(supportReplies(mailSender, email)).hasSize(1);
    }

    @Test
    void duplicateReplyDuringSmtpSeesTheCommittedAttemptAndLaterAcceptancePreservesAManualClose() throws Exception {
        String email = uniqueEmail("reply-pending");
        String token = api.registerStudent(email);
        long requestId = supportRequestId(createRequest(token, "Pending email"));
        String admin = api.adminToken();
        String path = ADMIN + "/" + requestId;
        String route = path + "/replies?operationId=" + UUID.randomUUID();
        var reply = Map.of("body", "Test reply");
        CountDownLatch sending = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        doAnswer(invocation -> {
            SimpleMailMessage mail = invocation.getArgument(0);
            if (mail.getSubject().startsWith("Re: #")) {
                sending.countDown();
                if (!release.await(15, TimeUnit.SECONDS)) {
                    throw new MailSendException("Timed out waiting for test");
                }
            }
            return null;
        }).when(mailSender).send(any(SimpleMailMessage.class));
        try (var worker = Executors.newSingleThreadExecutor()) {
            var first = worker.submit(() -> mockMvc.perform(api.jsonPost(route, admin, reply)));
            try {
                assertThat(sending.await(10, TimeUnit.SECONDS)).isTrue();
                mockMvc.perform(api.jsonPost(route, admin, reply))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                        .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("PENDING"));
                mockMvc.perform(api.authPost(path + "/solve", admin)).andExpect(status().isOk());
            } finally {
                release.countDown();
            }
            first.get(10, TimeUnit.SECONDS).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.request.status").value("SOLVED"))
                    .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("ACCEPTED"));
        }
        assertThat(supportReplies(mailSender, email)).hasSize(1);
        // The answer arrived after the manual close. It supersedes the unread "without a new reply" notice.
        assertThat(notificationsOf(email)).extracting(Notification::getTitle).containsExactly("Support replied");
    }

    private MockMultipartHttpServletRequestBuilder newRequest(String token, String subject) {
        MockMultipartHttpServletRequestBuilder request = api.authMultipart(OWN, token);
        request.param("topic", "CLASSES").param("subject", subject).param("message", "It stops after 10 seconds.");
        return request;
    }

    private int createRequest(String token, String subject) throws Exception {
        return api.data(mockMvc.perform(newRequest(token, subject)).andExpect(status().isOk()).andReturn())
                .path("number").asInt();
    }
}
