package com.example.aichinese;

import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static com.example.aichinese.support.LearningApiTestClient.fromNewClient;
import static com.example.aichinese.support.LearningApiTestClient.noStore;
import static com.example.aichinese.support.LearningApiTestClient.uniqueEmail;
import static com.example.aichinese.support.LearningApiTestClient.uniqueSuffix;
import static com.example.aichinese.support.MailAssertions.supportReplies;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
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
import java.sql.Timestamp;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;

import com.example.aichinese.dto.support.LearnerSupport;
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
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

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
        JsonNode created = api.okData(newRequest(token, "Screenshot download")
                .file(new MockMultipartFile("screenshot", "screen.png", "image/png", screenshot)));
        Long requestId = supportRequestId(created.path("number").asInt());
        String admin = api.adminToken();
        JsonNode detail = api.read(ADMIN + "/" + requestId, admin);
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
                .andExpect(jsonPath("$.data.messages[0].attachment.fileName").value("screenshot.png"))
                .andReturn());
        String file = "/attachments/" + detail.requiredAt("/messages/0/id").asLong();
        String attachmentPath = ADMIN + file;
        String learnerPath = OWN + "/" + number + file;
        mockMvc.perform(api.authGet(OWN + "/" + number, token))
                .andExpect(jsonPath("$.data.messages[0].hasScreenshot").value(true))
                .andExpect(jsonPath("$.data.messages[0].attachment").doesNotExist());
        mockMvc.perform(api.authGet(learnerPath, token)).andExpect(status().isOk())
                .andExpect(noStore())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, startsWith("attachment;")))
                .andExpect(content().bytes(screenshot));
        mockMvc.perform(api.authGet(learnerPath, api.registerStudent(uniqueEmail("other-screen"))))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.authGet(OWN + "/" + createRequest(token, "Another ticket") + file, token))
                .andExpect(status().isNotFound());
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
        var thread = api.read(mine, token);
        String old = thread.requiredAt("/request/updatedAt").asString();
        String last = thread.requiredAt("/messages/1/id").asString();
        solve(staff, admin);
        reopen(staff, admin);
        String follow = mine + "/replies?operationId=" + UUID.randomUUID();
        for (var action : List.of(api.jsonPost(staff + "/replies", admin, reply),
                api.authPost(mine + "/solve?operationId=" + UUID.randomUUID(), token))) {
            mockMvc.perform(action.param("expectedUpdatedAt", old).param("lastMessageId", last))
                    .andExpect(status().isConflict());
        }
        mockMvc.perform(api.supportFollowUp(follow, token, "First answer")
                        .param("expectedUpdatedAt", old).param("lastMessageId", last))
                .andExpect(status().isConflict());
        String current = api.read(mine, token)
                .requiredAt("/request/updatedAt").asString();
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
        long first = api.okData(api.jsonPost(staff, admin, Map.of("body", "First")))
                .path("messages").get(1).required("id").asLong();
        long latest = api.okData(api.jsonPost(staff, admin, Map.of("body", "Update")))
                .path("messages").get(2).required("id").asLong();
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
        long original = api.read(mine, token)
                .path("messages").get(0).required("id").asLong();
        String close = mine + "/solve?operationId=" + UUID.randomUUID() + "&lastMessageId=" + original;
        mockMvc.perform(api.authPost(close, other)).andExpect(status().isNotFound());
        mockMvc.perform(api.authPost(close, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("SOLVED"));
        mockMvc.perform(api.authGet(staff, admin)).andExpect(jsonPath("$.data.request.closedBy").value("REQUESTER"));
        reopen(staff, admin);
        mockMvc.perform(api.authPost(close, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"));
        mockMvc.perform(api.jsonPost(staff + "/replies", admin, Map.of("body", "An update")))
                .andExpect(status().isOk());
        mockMvc.perform(api.authPost(mine + "/solve?operationId=" + UUID.randomUUID() + "&lastMessageId=" + original, token))
                .andExpect(status().isConflict());
        long latest = api.read(mine, token)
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
        JsonNode seen = api.read(ADMIN + "/" + id, admin).path("messages").get(2);
        assertThat(seen.at("/attachment/fileName").asString()).isEqualTo("screenshot.png");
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
        String since = queuePlace(admin, number).required("waitingSince").asString();

        // Closed by mistake and undone.
        solve(staff, admin);
        reopen(staff, admin);
        assertThat(queuePlace(admin, number).required("waitingSince").asString()).isEqualTo(since);
        // A reply that did not reach them.
        doThrow(new MailSendException("Simulated unavailable mail relay")).when(mailSender).send(any(SimpleMailMessage.class));
        mockMvc.perform(api.jsonPost(staff + "/replies", admin, Map.of("body", "Which lesson is it?"))).andExpect(status().isOk());
        assertThat(queuePlace(admin, number).required("waitingSince").asString()).isEqualTo(since);
        // Something they add. The undelivered reply is not in their thread, so it cannot stand in the way.
        String mine = OWN + "/" + number;
        var thread = api.read(mine, token);
        assertThat(thread.path("messages")).hasSize(1);
        int adminNotices = adminNotices(id).size();
        mockMvc.perform(api.supportFollowUp(mine + "/replies?operationId=" + UUID.randomUUID()
                        + "&lastMessageId=" + thread.at("/messages/0/id").asLong(), token, "It is lesson 3.")
                        .param("expectedUpdatedAt", thread.at("/request/updatedAt").asString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                .andExpect(jsonPath("$.data.messages.length()").value(2));
        assertThat(queuePlace(admin, number).required("waitingSince").asString()).isEqualTo(since);
        assertThat(adminNotices(id)).hasSize(adminNotices);

        // An answer ends the wait; a question after it starts another one, behind the others.
        doNothing().when(mailSender).send(any(SimpleMailMessage.class));
        mockMvc.perform(api.jsonPost(staff + "/replies", admin, Map.of("body", "Please try again."))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.request.waitingSince").doesNotExist());
        mockMvc.perform(api.supportFollowUp(mine + "/replies?operationId=" + UUID.randomUUID(), token, "Still broken."))
                .andExpect(status().isOk());
        JsonNode later = queuePlace(admin, number);
        assertThat(OffsetDateTime.parse(later.required("waitingSince").asString())).isAfter(OffsetDateTime.parse(since));
        assertThat(later.required("index").asInt()).isEqualTo(1);
    }

    /** The request among this test's two in the Open tab, with its place there. */
    private JsonNode queuePlace(String admin, int number) throws Exception {
        JsonNode rows = api.okData(api.authGet(ADMIN, admin).param("status", "OPEN").param("q", "Queue place"))
                .at("/requests/items");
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
        long last = api.read(mine, token).at("/messages/4/id").asLong();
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

        long answer = api.read(OWN + "/" + number, token)
                .path("messages").get(1).required("id").asLong();
        mockMvc.perform(api.supportFollowUp(OWN + "/" + number + "/replies?operationId=" + UUID.randomUUID()
                        + "&lastMessageId=" + answer, token, "It does not work."))
                .andExpect(status().isOk());
        assertThat(adminNotices(id)).containsExactly("Support follow-up");
        long latest = api.read(OWN + "/" + number, token)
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
    void theOpenQueueListsEachRequestOnceAcrossItsPages() throws Exception {
        String token = api.registerStudent(uniqueEmail("support-pages"));
        String subject = "Queue pages " + uniqueSuffix();
        List<Integer> sent = List.of(
                createRequest(token, subject), createRequest(token, subject), createRequest(token, subject));
        // They have all waited equally long: the one sent first still comes first, on every page.
        jdbc.update("update support_requests set waiting_since = now() where subject = ?", subject);
        String admin = api.adminToken();

        List<Integer> listed = new ArrayList<>();
        for (int page = 0; page < sent.size(); page++) {
            listed.add(api.data(mockMvc.perform(api.authGet(ADMIN + "?status=OPEN&size=1&page=" + page, admin)
                            .param("q", subject))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.counts.OPEN").value(sent.size()))
                    .andReturn()).at("/requests/items/0/number").asInt());
        }
        assertThat(listed).isEqualTo(sent);
    }

    @Test
    void reopeningAnAnsweredRequestKeepsItsPlaceByClosingDeadline() throws Exception {
        String token = api.registerStudent(uniqueEmail("answered-order"));
        String subject = "Answered order " + uniqueSuffix();
        // The request with the earlier deadline has the higher ID.
        long second = supportRequestId(createRequest(token, subject));
        long first = supportRequestId(createRequest(token, subject));
        var admin = principalFor(ADMIN_EMAIL);
        supportService.reply(admin, first, "Earlier answer", null, null, null);
        supportService.reply(admin, second, "Later answer", null, null, null);
        // Consecutive replies can share a clock tick. Start with distinct deadlines and equal versions.
        var later = supportService.get(second).request();
        jdbc.update("""
                update support_requests
                   set created_at = created_at - interval 1 hour,
                       last_support_reply_at = last_support_reply_at - interval 1 hour,
                       closes_at = closes_at - interval 1 hour, updated_at = ?
                 where id = ?
                """, Timestamp.valueOf(later.updatedAt()), first);
        var deadline = supportService.get(first).request().closesAt();

        supportService.solve(admin, first, null, null);
        var reopened = supportService.reopen(admin, first, null).request();
        assertThat(reopened.closesAt()).isEqualTo(deadline);
        assertThat(reopened.closesAt()).isBefore(later.closesAt());
        assertThat(reopened.updatedAt()).isAfter(later.updatedAt());

        var queue = supportService.queue(SupportRequestStatus.ANSWERED, subject, 0, 20);
        assertThat(queue.requests().items()).extracting(row -> row.id()).containsExactly(first, second);

        jdbc.update("update support_requests set closes_at = ? where id = ?", Timestamp.valueOf(later.closesAt()), first);
        var tied = supportService.queue(SupportRequestStatus.ANSWERED, subject, 0, 20);
        assertThat(tied.requests().items()).extracting(row -> row.id()).containsExactly(second, first);
    }

    @Test
    void supportRepliesByEmailToTheLearner() throws Exception {
        String email = uniqueEmail("support-flow");
        String token = api.registerStudent(email);
        int number = createRequest(token, "Lesson video won't play");
        Long id = supportRequestId(number);
        String adminToken = api.adminToken();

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
        String original = api.read(path, admin)
                .required("request").required("updatedAt").asString();
        String solved = api.okData(api.authPost(path + "/solve", admin).param("expectedUpdatedAt", original))
                .required("request").required("updatedAt").asString();
        String reopened = api.okData(api.authPost(path + "/reopen", admin).param("expectedUpdatedAt", solved))
                .required("request").required("updatedAt").asString();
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
        assertThat(notificationsOf(email)).extracting(Notification::getTargetId, Notification::getTitle)
                .containsExactlyInAnyOrder(
                        tuple(unanswered, "Support request closed"), tuple(answered, "Support replied"));

        mockMvc.perform(api.authPost(ADMIN + "/" + unanswered + "/reopen", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                .andExpect(jsonPath("$.data.request.closedBy").doesNotExist())
                .andExpect(jsonPath("$.data.request.solvedAt").doesNotExist())
                .andExpect(jsonPath("$.data.request.closesAt").doesNotExist());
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

    /** A close and its undo reach the learner's bell only while they are true and only when they are news to them. */
    @Test
    void undoingACloseTellsTheLearnerOnlyWhatTheyDoNotKnow() throws Exception {
        String email = uniqueEmail("support-undo-notices");
        String token = api.registerStudent(email);
        String admin = api.adminToken();
        int number = createRequest(token, "Closed by mistake");
        String request = ADMIN + "/" + supportRequestId(number);

        solve(request, admin);
        assertThat(notificationsOf(email)).singleElement().satisfies(notice -> {
            assertThat(notice.getTitle()).isEqualTo("Support request closed");
            assertThat(notice.getMessage()).isEqualTo("Support closed request #" + number
                    + " without a new reply. Send a new request if you still need help.");
            assertThat(notice.getTargetPath()).isEqualTo("/student/support?request=" + number);
        });
        // Undone before it was read, the notice is gone too.
        reopen(request, admin);
        assertThat(notificationsOf(email)).isEmpty();

        // Once it was read, another one says what changed.
        solve(request, admin);
        readAllNotices(token);
        reopen(request, admin);
        assertThat(unreadTitles(email)).containsExactly("Support request reopened");
        assertThat(notificationsOf(email)).first().satisfies(notice -> {
            assertThat(notice.getMessage()).isEqualTo("Request #" + number
                    + " is open again. We will let you know here when support replies.");
            assertThat(notice.getTargetPath()).isEqualTo("/student/support?request=" + number);
        });
        // Closed again before that was read, the learner is told only that, and an undo tells them it is open once more.
        solve(request, admin);
        assertThat(unreadTitles(email)).containsExactly("Support request closed");
        reopen(request, admin);
        assertThat(unreadTitles(email)).containsExactly("Support request reopened");
        // Once they know that, undoing another close they have not read about changes nothing for them.
        readAllNotices(token);
        solve(request, admin);
        reopen(request, admin);
        assertThat(unreadTitles(email)).isEmpty();

        // The reply that the reopened notice promised replaces it. Closing an answered request sends no notice, so
        // undoing that has nothing to correct.
        solve(request, admin);
        readAllNotices(token);
        reopen(request, admin);
        mockMvc.perform(api.jsonPost(request + "/replies", admin, Map.of("body", "Fixed too."))).andExpect(status().isOk());
        solve(request, admin);
        reopen(request, admin);
        assertThat(unreadTitles(email)).containsExactly("Support replied");
        // They have written again since the close they read about, so undoing another one is no news to them either.
        readAllNotices(token);
        mockMvc.perform(api.supportFollowUp(OWN + "/" + number + "/replies?operationId=" + UUID.randomUUID(), token,
                "It happens again.")).andExpect(status().isOk());
        solve(request, admin);
        mockMvc.perform(api.authPost(request + "/reopen", admin))
                .andExpect(jsonPath("$.data.request.status").value("OPEN"));
        assertThat(unreadTitles(email)).isEmpty();
    }

    private List<String> unreadTitles(String email) {
        return notificationsOf(email).stream()
                .filter(notice -> notice.getNotificationStatus() == NotificationStatus.UNREAD)
                .map(Notification::getTitle).toList();
    }

    private void readAllNotices(String token) throws Exception {
        mockMvc.perform(api.authPatch("/api/v1/notifications/read-all", token)).andExpect(status().isOk());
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
        // Bare digits can also occur in unrelated subjects or generated email addresses.
        // Check the exact movement between tabs without assuming those matches do not exist.
        String digits = String.valueOf(number);
        JsonNode before = api.data(mockMvc.perform(api.authGet(ADMIN, adminToken).param("q", digits))
                .andExpect(status().isOk()).andReturn()).path("counts");
        assertThat(before.path("OPEN").asInt()).isPositive();
        solve(ADMIN + "/" + id, adminToken);

        mockMvc.perform(api.authGet(ADMIN, adminToken).param("status", "SOLVED").param("q", digits))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.counts.OPEN").value(before.path("OPEN").asInt() - 1))
                .andExpect(jsonPath("$.data.counts.ANSWERED").value(before.path("ANSWERED").asInt()))
                .andExpect(jsonPath("$.data.counts.SOLVED").value(before.path("SOLVED").asInt() + 1))
                .andExpect(jsonPath("$.data.requests.items[0].id").value(id));
        for (String search : List.of("#" + number, email.toUpperCase(Locale.ROOT), subject)) {
            mockMvc.perform(api.authGet(ADMIN, adminToken).param("status", "SOLVED").param("q", search))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.counts.OPEN").value(0))
                    .andExpect(jsonPath("$.data.counts.SOLVED").value(1))
                    .andExpect(jsonPath("$.data.requests.items[0].id").value(id));
        }
        mockMvc.perform(api.authGet(ADMIN, adminToken).param("q", "Lookup-100"))
                .andExpect(jsonPath("$.data.counts.SOLVED").value(0))
                .andExpect(jsonPath("$.data.requests.totalItems").value(0));
        mockMvc.perform(api.authGet(ADMIN, adminToken).param("q", "x".repeat(201)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.fieldErrors.search[0]").value("Keyword must not exceed 200 characters."));
    }

    @Test
    void visitorsWriteThroughTheHelpPageAndAdminsSolveRequests() throws Exception {
        String email = uniqueEmail("support-visitor");
        int number = api.data(mockMvc.perform(visitorRequest(Map.of(
                        "email", email,
                        "topic", "ACCOUNT",
                        "message", "\uFE0F\nCan't sign in after resetting my password\nThe new one fails.")))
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
    }

    @Test
    void aVisitorNeedsAnAddressAKnownTopicAndAVisibleMessage() throws Exception {
        String email = uniqueEmail("support-visitor-form");
        for (var form : List.of(
                Map.of("email", "not-an-email", "topic", "OTHER", "message", "Hello"),
                Map.of("email", email, "topic", "FOO", "message", "Unknown topic."),
                Map.of("email", email, "topic", "OTHER", "message", "\u00a0\u2007\ufeff"),
                Map.of("email", email, "topic", "OTHER", "message", "\u200B\u202E\u00AD"))) {
            mockMvc.perform(visitorRequest(form)).andExpect(status().isBadRequest());
        }
    }

    @Test
    void inboxIsScopedToTheSignedInAccountEvenWhenAVisitorUsesTheSameAddress() throws Exception {
        String email = uniqueEmail("own-requests");
        String token = api.registerStudent(email);
        String other = api.registerStudent(uniqueEmail("other-requests"));
        int number = createRequest(token, "My request");
        int anonymous = api.sendVisitorRequest(
                Map.of("email", email, "topic", "ACCOUNT", "message", "Another request"));
        mockMvc.perform(api.authGet(OWN, token)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalItems").value(1))
                .andExpect(jsonPath("$.data.items[0].number").value(number));
        mockMvc.perform(api.authGet(OWN + "/" + anonymous, token)).andExpect(status().isNotFound());
        mockMvc.perform(api.authGet(OWN + "/" + number, other)).andExpect(status().isNotFound());
        mockMvc.perform(api.supportFollowUp(OWN + "/" + number + "/replies?operationId=" + UUID.randomUUID(),
                other, "Not mine")).andExpect(status().isNotFound());
    }

    /** Closing requires a version and an operation ID, and the learner endpoint uses public ticket numbers. */
    @Test
    void closingNeedsAVersionAnOperationIdAndAKnownNumber() throws Exception {
        String token = api.registerStudent(uniqueEmail("support-owner"));
        String request = OWN + "/" + createRequest(token, "Private");

        mockMvc.perform(api.authPost(request + "/solve", token)).andExpect(status().isBadRequest());
        mockMvc.perform(api.authPost(OWN + "/" + Integer.MAX_VALUE + "/solve?lastMessageId=1&operationId="
                        + UUID.randomUUID(), token))
                .andExpect(status().isNotFound());
        mockMvc.perform(api.authGet(request, token)).andExpect(jsonPath("$.data.request.status").value("OPEN"));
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
    }

    /** A named upload of 0 bytes is refused, not silently ignored. */
    @Test
    void anEmptyScreenshotIsRefused() throws Exception {
        String token = api.registerStudent(uniqueEmail("support-empty-screenshot"));

        mockMvc.perform(newRequest(token, "Empty screenshot test")
                        .file(new MockMultipartFile("screenshot", "empty.png", "image/png", new byte[0])))
                .andExpect(status().isBadRequest());
    }

    @Test
    void repeatedVisitorAndScreenshotSubmissionsReturnTheOriginalTicket() throws Exception {
        String email = uniqueEmail("visitor-retry");
        UUID key = UUID.randomUUID();
        var visitor = Map.of("email", email, "topic", "OTHER", "message", "Can you help?", "operationId", key);
        int number = api.sendVisitorRequest(visitor);
        mockMvc.perform(visitorRequest(visitor))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.number").value(number));
        mockMvc.perform(visitorRequest(
                        Map.of("email", email, "topic", "OTHER", "message", "Another subject", "operationId", key)))
                .andExpect(status().isConflict());

        String token = api.registerStudent(uniqueEmail("screenshot-retry"));
        String uploadKey = UUID.randomUUID().toString();
        var screenshot = new MockMultipartFile("screenshot", "example.png", "image/png", TestUploadFixtures.minimalPng());
        var upload = newRequest(token, "Test upload").file(screenshot).param("operationId", uploadKey);
        int uploadNumber = api.okData(upload).path("number").asInt();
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
                .andExpect(jsonPath("$.data.messages[0].attachment.fileName").value("screenshot.png"));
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
        mockMvc.perform(api.authPost(request + "/replies/" + (replyId - 1) + "/publish", admin)).andExpect(status().isNotFound());

        // A second attempt replaces the first: only the last reply can be published, or the learner would read it twice.
        long secondId = api.okData(api.jsonPost(request + "/replies", admin, Map.of("body", "Open Account.")))
                .at("/messages/2/id").asLong();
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

        int visitorNumber = api.sendVisitorRequest(
                Map.of("email", uniqueEmail("visitor-publish"), "topic", "OTHER", "message", "Hello"));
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
    void aReplyThatBecomesVisibleBeforeAnExistingFollowUpChangesTheThreadVersion() throws Exception {
        String email = uniqueEmail("reply-late");
        String token = api.registerStudent(email);
        int number = createRequest(token, "Delayed reply");
        var learner = principalFor(email);
        var admin = principalFor(ADMIN_EMAIL);
        List<LearnerSupport.Conversation> duringDelivery = new ArrayList<>();
        doAnswer(invocation -> {
            SimpleMailMessage mail = invocation.getArgument(0);
            if (mail.getSubject().startsWith("Re: #")) {
                // SMTP is still pending, so the learner sees only their original question and follow-up.
                duringDelivery.add(supportService.followUp(learner, number, "More details", null,
                        UUID.randomUUID(), null, null));
            }
            return null;
        }).when(mailSender).send(any(SimpleMailMessage.class));

        supportService.reply(admin, supportRequestId(number), "An answer", null, null, null);
        var before = duringDelivery.getFirst();
        var after = supportService.conversation(learner, number);
        assertThat(before.messages()).hasSize(2);
        assertThat(after.messages()).hasSize(3);
        assertThat(after.messages().getLast()).isEqualTo(before.messages().getLast());
        assertThat(after.request().status()).isEqualTo(SupportRequestStatus.OPEN);
        assertThat(after.request().updatedAt()).isAfter(before.request().updatedAt());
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
                solve(path, admin);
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

    /**
     * The server stopped while mailing a reply, so its outcome was never recorded. After the limit it counts as
     * unconfirmed, and staff can publish it. An outcome that does arrive later leaves the published reply as it is.
     */
    @Test
    void aReplyWhoseOutcomeWasLostCanBePublishedAndALateOutcomeChangesNothing() throws Exception {
        String email = uniqueEmail("reply-lost");
        String token = api.registerStudent(email);
        int number = createRequest(token, "Lost outcome");
        long requestId = supportRequestId(number);
        String admin = api.adminToken();
        String request = ADMIN + "/" + requestId;
        List<Long> published = new ArrayList<>();
        doAnswer(invocation -> {
            SimpleMailMessage mail = invocation.getArgument(0);
            if (mail.getSubject().startsWith("Re: #")) {
                // Two minutes is the limit: just before it the reply still waits, after it the outcome is lost.
                long replyId = pendingReplyAged(requestId, 110);
                mockMvc.perform(api.authGet(request, admin))
                        .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("PENDING"));
                String publish = request + "/replies/" + replyId + "/publish";
                mockMvc.perform(api.authPost(publish, admin)).andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("PENDING"));
                pendingReplyAged(requestId, 130);
                mockMvc.perform(api.authGet(request, admin))
                        .andExpect(jsonPath("$.data.request.status").value("OPEN"))
                        .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("UNCONFIRMED"));
                mockMvc.perform(api.authPost(publish, admin)).andExpect(status().isOk())
                        .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                        .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("IN_APP"));
                published.add(replyId);
            }
            return null;
        }).when(mailSender).send(any(SimpleMailMessage.class));

        mockMvc.perform(api.jsonPost(request + "/replies", admin, Map.of("body", "Open Account.")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.request.status").value("ANSWERED"))
                .andExpect(jsonPath("$.data.messages[1].deliveryStatus").value("IN_APP"));

        assertThat(published).hasSize(1);
        mockMvc.perform(api.authGet(OWN + "/" + number, token))
                .andExpect(jsonPath("$.data.messages.length()").value(2))
                .andExpect(jsonPath("$.data.messages[1].id").value(published.getFirst()));
        assertThat(notificationsOf(email)).extracting(Notification::getTitle).containsExactly("Support replied");
        assertThat(jdbc.queryForObject("select count(*) from audit_logs where action_type = 'SUPPORT_REPLY_SENT' and target_id = ?",
                Long.class, requestId)).isOne();
    }

    /** The request's reply that is still being mailed, made to look {@code seconds} old. */
    private long pendingReplyAged(long requestId, int seconds) {
        long replyId = jdbc.queryForObject(
                "select id from support_messages where request_id = ? and delivery_status = 'PENDING'", Long.class, requestId);
        jdbc.update("update support_messages set created_at = ? where id = ?",
                Timestamp.valueOf(LocalDateTime.now().minusSeconds(seconds)), replyId);
        return replyId;
    }

    /** Support closes the request with this admin path. */
    private void solve(String request, String admin) throws Exception {
        mockMvc.perform(api.authPost(request + "/solve", admin)).andExpect(status().isOk());
    }

    private void reopen(String request, String admin) throws Exception {
        mockMvc.perform(api.authPost(request + "/reopen", admin)).andExpect(status().isOk());
    }

    /** The form of the public Help page, sent signed out. */
    private MockHttpServletRequestBuilder visitorRequest(Map<String, ?> form) throws Exception {
        return api.jsonPost("/api/v1/public/support", null, form).with(fromNewClient());
    }

    private MockMultipartHttpServletRequestBuilder newRequest(String token, String subject) {
        MockMultipartHttpServletRequestBuilder request = api.authMultipart(OWN, token);
        request.param("topic", "CLASSES").param("subject", subject).param("message", "It stops after 10 seconds.");
        return request;
    }

    private int createRequest(String token, String subject) throws Exception {
        return api.okData(newRequest(token, subject))
                .path("number").asInt();
    }
}
