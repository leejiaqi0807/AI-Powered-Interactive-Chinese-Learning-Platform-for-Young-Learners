package com.example.aichinese.dto;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDateTime;
import java.util.List;

import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.ai.AdminAiProvidersDto;
import com.example.aichinese.dto.ai.AiQuizGeneratorRequest;
import com.example.aichinese.dto.ai.AiQuizGeneratorResponse;
import com.example.aichinese.dto.ai.AiStoryGeneratorRequest;
import com.example.aichinese.dto.ai.AiStoryGeneratorResponse;
import com.example.aichinese.dto.ai.AiStoryLineResponse;
import com.example.aichinese.dto.ai.CreateAiResponseReportRequest;
import com.example.aichinese.dto.ai.CreatePracticeCheckRequest;
import com.example.aichinese.dto.ai.QuizDraftRequest;
import com.example.aichinese.dto.ai.ReviewAiResponseReportRequest;
import com.example.aichinese.dto.ai.XiaomeiResponses;
import com.example.aichinese.dto.audit.AuditQueryParams;
import com.example.aichinese.dto.auth.AcceptAdminInviteRequest;
import com.example.aichinese.dto.auth.AuthResponse;
import com.example.aichinese.dto.auth.ChangePasswordRequest;
import com.example.aichinese.dto.auth.EmailChangeRequest;
import com.example.aichinese.dto.auth.LinkTokenResponse;
import com.example.aichinese.dto.auth.LoginRequest;
import com.example.aichinese.dto.auth.RegisterStudentRequest;
import com.example.aichinese.dto.auth.ResetPasswordRequest;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.dto.communication.NotificationResponse;
import com.example.aichinese.dto.learn.AdminPracticeSetDetailResponse;
import com.example.aichinese.dto.learn.HintDto;
import com.example.aichinese.dto.learn.LessonPlayResponse;
import com.example.aichinese.dto.learn.LevelCheckNextResponse;
import com.example.aichinese.dto.learn.MistakeReviewResponse;
import com.example.aichinese.dto.learn.PracticeItemAnswerRequest;
import com.example.aichinese.dto.learn.PracticeSetResponse;
import com.example.aichinese.dto.learn.TypingCandidatesDto;
import com.example.aichinese.dto.plan.PlanRequests;
import com.example.aichinese.dto.plan.PlanResponses;
import com.example.aichinese.dto.support.SupportRequestDetailResponse;
import com.example.aichinese.dto.support.SupportRequestSummaryResponse;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.LearningStage;
import com.example.aichinese.entity.enums.PlanGoal;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.entity.enums.PlanStepKind;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.entity.enums.SupportRequesterRole;
import com.example.aichinese.entity.enums.SupportTopic;
import com.example.aichinese.repository.AuditLogRepository.AddressRelease;
import com.example.aichinese.repository.AuditLogRepository.ConfirmedAddress;
import com.example.aichinese.repository.LearningPlanRepository.XiaomeiPlanGoal;

/**
 * Request and response DTOs carrying credentials, tokens, or personal free text keep them out of {@code toString()}
 * so they never leak into logs or exception messages.
 */
class DtoToStringRedactionTests {

    private static final LocalDateTime AT = LocalDateTime.of(2026, 11, 22, 9, 30);

    @Test
    void accountHistoryAndConversationProjectionsKeepPersonalTextOutOfDiagnostics() {
        String email = "jane@example.com";
        var goal = new XiaomeiPlanGoal("Visit Jane", PlanReason.TRAVEL, "Family", "TRAVEL", "Meet friends");

        assertThat(List.of(new ConfirmedAddress(email, AT), new AddressRelease(email, AT), goal))
                .allSatisfy(row -> assertThat(row.toString()).doesNotContain(email, "Jane", "Family", "Meet friends"));
    }

    @Test
    void supportDetailAndSummaryHideRequesterIdentitySubjectAndAttachmentFilename() {
        var summary = new SupportRequestSummaryResponse(
                12L, 1042, SupportTopic.ACCOUNT, "Jane's login issue", SupportRequestStatus.OPEN,
                "Jane Doe", "jane@example.com", SupportRequesterRole.STUDENT, AT, AT, AT, null, null, null);
        var message = new SupportRequestDetailResponse.Message(
                7L, false, "Jane Doe", "My IC number is on the photo.", AT, null,
                new SupportRequestDetailResponse.Attachment("Jane_Doe_IC.png", 2048));
        var detail = new SupportRequestDetailResponse(summary, 3L, true, List.of(message));

        assertThat(detail.toString())
                .doesNotContain("Jane", "jane@example.com", "login issue", "IC number")
                .contains("number=1042", "fileSize=2048");
    }

    @Test
    void notificationHidesItsTitleAndMessage() {
        var notification = new NotificationResponse(
                5L, "New question from Jane Doe", "A visitor (jane@example.com) sent #1042.", "SUPPORT", "UNREAD",
                "/admin/support", AT);

        assertThat(notification.toString())
                .doesNotContain("Jane", "jane@example.com")
                .contains("type=SUPPORT", "status=UNREAD", "targetPath=/admin/support");
    }

    @Test
    void xiaomeiAndAiGeneratorDtosRedactFreeTextAndPersonalTopics() {
        var line = new AiStoryLineResponse("你好，小红", "Nǐ hǎo, Xiǎohóng", "Hello, Xiaohong");
        var note = new XiaomeiResponses.MemoryNote(9L, "Traveling to Beijing with Jane Doe", PlanReason.TRAVEL);
        var reply = new XiaomeiResponses.Reply(AiRequestStatus.SUCCESS, null, line, "去北京看小红", "Keep Jane's name private");
        var summary = new XiaomeiResponses.Summary(AiRequestStatus.SUCCESS, null, line,
                "Great chat with Jane", List.of(line), List.of(line), List.of(note));
        var quizReq = new AiQuizGeneratorRequest("Ordering food for Jane", 5, "en");
        var draftReq = new QuizDraftRequest(11L, "Ordering food for Jane", "HSK 1 personal", 5, "en");
        var storyReq = new AiStoryGeneratorRequest("Jane's trip to Penang", "ms");
        var quizRes = new AiQuizGeneratorResponse(
                "Ordering food for Jane",
                List.of(new AiQuizGeneratorResponse.Question(
                        "What did Jane order?", QuizQuestionType.MULTIPLE_CHOICE, List.of("茶", "饭"),
                        "茶", "Jane ordered tea.", "chá", "tea")),
                AiRequestStatus.SUCCESS,
                null);
        var storyRes = new AiStoryGeneratorResponse(
                "Jane's trip to Penang",
                "Jane's Penang Story",
                List.of(line),
                List.of(new AiStoryGeneratorResponse.VocabularyItem("小红", "Xiǎohóng", "Xiaohong", "Xiaohong")),
                List.of(new AiStoryGeneratorResponse.ComprehensionQuestion("Who is Jane?", List.of("A"), "A")),
                AiRequestStatus.SUCCESS,
                null);

        assertThat(line.toString()).doesNotContain("小红", "Xiǎohóng", "Xiaohong");
        assertThat(note.toString()).doesNotContain("Beijing", "Jane").contains("id=9", "planReason=TRAVEL");
        assertThat(reply.toString()).doesNotContain("小红", "北京", "Jane").contains("status=SUCCESS");
        assertThat(summary.toString()).doesNotContain("小红", "Jane", "Beijing")
                .contains("newExpressions=1", "wordsUsed=1", "memory=1");
        assertThat(quizReq.toString()).doesNotContain("Jane", "Ordering")
                .contains("numberOfQuestions=5", "languagePreference=en");
        assertThat(draftReq.toString()).doesNotContain("Jane", "Ordering", "personal")
                .contains("lessonId=11", "numberOfQuestions=5", "languagePreference=en");
        assertThat(storyReq.toString()).doesNotContain("Jane", "Penang").contains("languagePreference=ms");
        assertThat(quizRes.toString()).doesNotContain("Jane", "Ordering").contains("questions=1", "status=SUCCESS");
        assertThat(quizRes.questions().getFirst().toString()).doesNotContain("Jane", "tea", "茶");
        assertThat(storyRes.toString()).doesNotContain("Jane", "Penang", "小红")
                .contains("lines=1", "vocabularyList=1", "comprehensionQuestions=1", "status=SUCCESS");
        assertThat(storyRes.vocabularyList().getFirst().toString()).doesNotContain("小红", "Xiǎohóng", "Xiaohong");
        assertThat(storyRes.comprehensionQuestions().getFirst().toString()).doesNotContain("Jane");
    }

    @Test
    void diagnosticCategoriesShowOnlyRecognizedValues() {
        String privateText = "Jane Example";
        var chatQuiz = new AiQuizGeneratorRequest("Greetings", 3, privateText);
        var invite = new AcceptAdminInviteRequest(null, null, null, null, privateText);
        var report = new CreateAiResponseReportRequest(null, null, null, privateText, privateText, null, null, null);
        var decision = new ReviewAiResponseReportRequest(privateText, "Reviewed");
        var practice = new CreatePracticeCheckRequest(privateText, "你好", null, privateText);
        var audit = new AuditQueryParams(privateText, List.of(privateText), List.of(privateText), false, privateText, privateText,
                null, null, 5L);
        var provider = new AdminAiProvidersDto.UpdateRequest(null, privateText, null, privateText, null,
                privateText, null, privateText, null, null);

        assertThat(List.of(chatQuiz, invite, report, decision, practice, audit, provider))
                .allSatisfy(value -> assertThat(value.toString()).doesNotContain(privateText));
        assertThat(audit.toString()).contains("matchedActions=1", "userId=5");
        assertThat(new AuditQueryParams(null, null, null, false, null, null, null, null, null).toString())
                .contains("matchedActions=0");
        var resolved = new ReviewAiResponseReportRequest("resolved", "Reviewed");
        assertThat(resolved.toString()).contains("status=RESOLVED");
    }

    @Test
    void planDiagnosticsKeepLanguageCodesWithoutEchoingPersonalText() {
        String privateText = "Jane Example";
        var build = new PlanRequests.BuildRequest(null, null, privateText, null);
        var update = new PlanRequests.UpdateGoalRequest(null, privateText, 1L, null, false);
        var retake = new PlanRequests.RetakeRequest(List.of(), privateText, null, null, null);

        assertThat(List.of(build, update, retake)).allSatisfy(request ->
                assertThat(request.toString()).doesNotContain(privateText).contains("language=null"));
        assertThat(build.language()).isEqualTo(privateText);
        assertThat(new PlanRequests.RetakeRequest(List.of(), "ms", null, null, null).toString()).contains("language=ms");
    }

    @Test
    void practiceDiagnosticsKeepCatalogKeysWithoutEchoingFreeText() {
        String privateText = "Jane Example";
        var answer = new PracticeItemAnswerRequest(privateText, null, null, false);
        var hint = new HintDto.Request(privateText, null, null);
        var candidates = new TypingCandidatesDto.Request(privateText, "ni");
        assertThat(List.of(answer, hint, candidates)).allSatisfy(request ->
                assertThat(request.toString()).doesNotContain(privateText));
        assertThat(answer.itemKey()).isEqualTo(privateText);
        assertThat(new HintDto.Request("0", null, null).toString()).contains("itemKey=0");

        var typing = new TypingCandidatesDto.Request("17", "ni hao jane");
        var check = new CreatePracticeCheckRequest("HANDWRITING", "你好 Jane", 5L, "en");
        assertThat(typing.toString()).doesNotContain("ni hao", "jane").contains("itemKey=17");
        assertThat(check.toString()).doesNotContain("你好", "Jane").contains("type=HANDWRITING", "lessonId=5");
    }

    @Test
    void adminPracticeSetDetailAndHistoryRedactAuthorAndActorPii() {
        var entry = new AdminPracticeSetDetailResponse.HistoryEntry("UPDATED", "admin.jane@example.com", AT);
        var detail = new AdminPracticeSetDetailResponse(
                4L, PracticeType.FLASHCARDS, "Greetings", LearningStage.GUIDED, 1, 10,
                ContentStatus.PUBLISHED, AT, "Jane Admin", 15L, List.of(), null, null, List.of(entry), "revision");

        assertThat(entry.toString()).doesNotContain("admin.jane@example.com").contains("action=UPDATED");
        assertThat(detail.toString()).doesNotContain("Jane Admin", "admin.jane@example.com")
                .contains("id=4", "type=FLASHCARDS", "history=1");
    }

    @Test
    void authAndCredentialDtosRedactSecretsTokensAndEmails() {
        var login = new LoginRequest("jane@example.com", "SuperSecret123!", true);
        var register = new RegisterStudentRequest("Jane Doe", "jane@example.com", "SuperSecret123!", "SuperSecret123!", "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION);
        var changePassword = new ChangePasswordRequest("OldSecret123!", "NewSecret456!", "NewSecret456!");
        var reset = new ResetPasswordRequest("raw-reset-token-999", "NewSecret456!", "NewSecret456!");
        var emailChange = new EmailChangeRequest("newjane@example.com", "OldSecret123!");
        var acceptInvite = new AcceptAdminInviteRequest("raw-invite-token-888", "Jane Admin", "NewSecret456!", "NewSecret456!", "ms");
        var auth = new AuthResponse("eyJhbGciOiJIUzI1NiJ9.secret.payload");
        var link = new LinkTokenResponse("jane@example.com");

        for (Object dto : List.of(login, register, changePassword, reset, emailChange, acceptInvite, auth, link)) {
            assertThat(dto.toString()).doesNotContain(
                    "jane@example.com", "newjane@example.com", "Jane",
                    "SuperSecret123!", "OldSecret123!", "NewSecret456!",
                    "raw-reset-token-999", "raw-invite-token-888", "eyJhbGciOiJIUzI1NiJ9");
        }
    }

    @Test
    void planStepIncludesChineseTitleWhileRedactingReason() {
        var step = new PlanResponses.Step(
                1, PlanStepKind.LEARN_UNIT, 10L, "Say hello", "你好", 1, 5, 2, 40,
                PlanResponses.StepStatus.IN_PROGRESS, false, false, 1, 2, null,
                "Tailored for Jane's family trip to Penang", List.of(PlanGoal.INTRODUCE_MYSELF), null);
        assertThat(step.toString())
                .contains("title=Say hello", "titleZh=你好")
                .doesNotContain("Jane", "Penang");
    }

    @Test
    void learnRunResponseDtosRedactSignedRunTokens() {
        var levelCheck = new LevelCheckNextResponse(null, null, false, null, 1, 8, "signed-level-check-token-123");
        var lessonPlay = new LessonPlayResponse(
                "Greetings", LearnLessonKind.LESSON, null, List.of(), AT, "signed-lesson-hmac-456");
        var mistakeReview = new MistakeReviewResponse(List.of(), List.of(), AT, "signed-mistake-hmac-789");
        var practiceSet = new PracticeSetResponse(
                3L, "Greetings", PracticeType.LISTENING, LearningStage.GUIDED, 15, false, List.of(), List.of(),
                null, null, AT, "signed-practice-hmac-012", "revision");

        for (Object dto : List.of(levelCheck, lessonPlay, mistakeReview, practiceSet)) {
            assertThat(dto.toString())
                    .doesNotContain(
                            "signed-level-check-token-123",
                            "signed-lesson-hmac-456",
                            "signed-mistake-hmac-789",
                            "signed-practice-hmac-012")
                    .contains("<redacted>");
        }
    }

    @Test
    void classAnswerDtosRedactLearnerSubmittedText() {
        var saved = new LessonResponses.SavedAnswer(1L, null, "Jane's personal free-text answer");
        var reviewed = new LessonResponses.ReviewedQuestion(
                1L, 1, "Prompt", null, null, "Jane's submitted answer", "你好", false, "Explanation", null);
        var chosen = new ClassRequests.ChosenPair(2L, "Jane's chosen meaning");

        assertThat(saved.toString()).doesNotContain("Jane", "personal").contains("questionId=1");
        assertThat(reviewed.toString()).doesNotContain("Jane", "submitted").contains("questionId=1");
        assertThat(chosen.toString()).doesNotContain("Jane", "chosen").contains("wordId=2");
    }
}
