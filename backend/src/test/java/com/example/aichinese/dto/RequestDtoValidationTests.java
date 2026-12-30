package com.example.aichinese.dto;

import static java.util.Collections.singletonList;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;
import java.util.stream.LongStream;

import org.junit.jupiter.api.AutoClose;
import org.junit.jupiter.api.Test;

import com.example.aichinese.dto.account.DeleteAccountRequest;
import com.example.aichinese.dto.admin.AdminDeactivationRequest;
import com.example.aichinese.dto.admin.AdminInviteRequest;
import com.example.aichinese.dto.admin.AdminReactivationRequest;
import com.example.aichinese.dto.ai.AdminAiSettingsUpdateRequest;
import com.example.aichinese.dto.ai.AiChatRequest;
import com.example.aichinese.dto.ai.AiQuizGeneratorRequest;
import com.example.aichinese.dto.ai.AiStoryGeneratorRequest;
import com.example.aichinese.dto.ai.CreateAiResponseReportRequest;
import com.example.aichinese.dto.ai.QuizDraftRequest;
import com.example.aichinese.dto.ai.ReviewAiResponseReportRequest;
import com.example.aichinese.dto.ai.XiaomeiConversationRequest;
import com.example.aichinese.dto.ai.XiaomeiReplyRequest;
import com.example.aichinese.dto.ai.XiaomeiTurnRequest;
import com.example.aichinese.dto.auth.AcceptAdminInviteRequest;
import com.example.aichinese.dto.auth.ChangePasswordRequest;
import com.example.aichinese.dto.auth.EmailChangeRequest;
import com.example.aichinese.dto.auth.ForgotPasswordRequest;
import com.example.aichinese.dto.auth.LoginRequest;
import com.example.aichinese.dto.auth.RegisterStudentRequest;
import com.example.aichinese.dto.auth.ResetPasswordRequest;
import com.example.aichinese.dto.auth.UpdateProfileRequest;
import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.QuizOptionRequest;
import com.example.aichinese.dto.classes.QuizQuestionRequest;
import com.example.aichinese.dto.classes.QuizSubmissionAnswerRequest;
import com.example.aichinese.dto.communication.NotificationIdsRequest;
import com.example.aichinese.dto.learn.HintPolicyDto;
import com.example.aichinese.dto.learn.LevelCheckNextRequest;
import com.example.aichinese.dto.learn.LevelCheckQuestionDto;
import com.example.aichinese.dto.learn.PracticeCompleteRequest;
import com.example.aichinese.dto.learn.PracticeItemAnswerRequest;
import com.example.aichinese.dto.learn.QuestionAnswerRequest;
import com.example.aichinese.dto.support.CreateSupportRequest;
import com.example.aichinese.dto.support.VisitorSupportRequest;
import com.example.aichinese.entity.enums.LevelCheckDifficulty;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.entity.enums.SupportTopic;
import com.example.aichinese.entity.enums.XiaomeiScenario;
import tools.jackson.databind.ObjectMapper;

import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import jakarta.validation.ValidatorFactory;

/**
 * Pins what the request DTOs accept (their Jakarta Validation annotations) and how their constructors trim and clean
 * text before it is validated. Acts as a contract guard so a future refactor that loosens a {@code @NotBlank} /
 * {@code @Size} / {@code @Min} / {@code @Positive} constraint trips an explicit unit failure rather than silently
 * widening the API attack surface.
 */
class RequestDtoValidationTests {

    @AutoClose
    private static final ValidatorFactory VALIDATOR_FACTORY = Validation.buildDefaultValidatorFactory();
    private static final Validator VALIDATOR = VALIDATOR_FACTORY.getValidator();

    private static final String IDEOGRAPHIC_SPACE = "\u3000";
    private static final String MULTIPLE_CHOICE = "MULTIPLE_CHOICE";
    private static final String QUESTION_PROMPT = "Choose the correct answer.";
    private static final int TOO_MANY_OPTIONS = 11;

    @Test
    void contentRequestIdsMustBePositive() {
        ClassRequests.ClassDetails details = new ClassRequests.ClassDetails("Class", "Description", -3L, null);
        ClassRequests.LessonContent content = new ClassRequests.LessonContent("Lesson", -1L, List.of());
        QuizDraftRequest draft = new QuizDraftRequest(-1L, "Greetings", null, 3, null);

        assertViolationPathsContain(details, "categoryId");
        assertViolationPathsContain(content, "unitId");
        assertViolationPathsContain(draft, "lessonId");
        assertViolationPathsContain(new QuizDraftRequest(null, "Greetings", null, 3, null), "lessonId");
    }

    /** A lesson quiz has exactly 5 questions: an AI draft writes 1 to 5 of them, a new question goes at place 1 or later. */
    @Test
    void quizDraftsAndNewQuestionsStayWithinTheFiveQuestionsOfALessonQuiz() {
        assertThat(VALIDATOR.validate(new QuizDraftRequest(1L, "Greetings", null, 5, null))).isEmpty();
        assertViolationPathsContain(new QuizDraftRequest(1L, "Greetings", null, 6, null), "numberOfQuestions");
        assertViolationPathsContain(new QuizDraftRequest(1L, "Greetings", null, 0, null), "numberOfQuestions");
        assertViolationPathsContain(new QuizQuestionRequest(MULTIPLE_CHOICE, QUESTION_PROMPT, null, 5,
                List.of(new QuizOptionRequest("A", true, null)), null, null, null, null, 0, true), "position");
        assertViolationPathsContain(new QuizQuestionRequest(MULTIPLE_CHOICE, QUESTION_PROMPT, null, 101,
                List.of(new QuizOptionRequest("A", true, null)), null, null, null, null, 1, false), "points");
        assertViolationPathsContain(new ClassRequests.QuizSettings(null), "hintsAllowed");
    }

    /** The Undo of "Mark all as read" sends the ids it got back: a list is required, at most 1000 of them. */
    @Test
    void markingNotificationsUnreadNeedsAListOfIds() {
        assertThat(VALIDATOR.validate(new NotificationIdsRequest(List.of()))).isEmpty();
        assertViolationPathsContain(new NotificationIdsRequest(null), "ids");
        assertViolationPathsContain(new NotificationIdsRequest(
                LongStream.rangeClosed(1, 1001).boxed().toList()), "ids");
        assertViolationPathStartsWith(new NotificationIdsRequest(singletonList(null)), "ids");
        assertViolationPathStartsWith(new NotificationIdsRequest(List.of(0L)), "ids");
        assertViolationPathStartsWith(new NotificationIdsRequest(List.of(-5L)), "ids");
    }

    @Test
    void newPasswordsCountUnicodeCodePointsButExistingCredentialsRemainUsable() {
        String email = "a@example.com";
        for (String value : List.of("😀💧🐏🍍", "abc123𠮷")) {
            assertViolationPathsContain(new RegisterStudentRequest("Name", email, value, value, "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION), "password");
            assertViolationPathsContain(new AcceptAdminInviteRequest("token", "Name", value, value, "en"), "password");
            assertViolationPathsContain(new ResetPasswordRequest("token", value, value), "password");
            assertViolationPathsContain(new ChangePasswordRequest("old", value, value), "newPassword");
            assertThat(VALIDATOR.validate(new LoginRequest(email, value, true))).isEmpty();
            String valid = "abcd123𠮷";
            assertThat(VALIDATOR.validate(new ChangePasswordRequest(value, valid, valid))).isEmpty();
        }
        String symbols = "😀".repeat(8);
        assertThat(VALIDATOR.validate(new RegisterStudentRequest("Name", email, symbols, symbols, "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION))).isEmpty();
        assertThat(messages(new ResetPasswordRequest("token", "short", "short"), "password"))
                .containsExactly("Password must be at least 8 characters");
        assertThat(messages(new ChangePasswordRequest("old", "short", "short"), "newPassword"))
                .containsExactly("Password must be at least 8 characters.");
    }

    /** BCrypt caps passwords at 72 UTF-8 bytes: 25 CJK characters (75 bytes) must fail even though length < 72. */
    @Test
    void maxUtf8BytesRejectsMultiBytePasswordsExceeding72Bytes() {
        String multiByteOverLimit = "汉".repeat(25);
        assertThat(multiByteOverLimit).hasSize(25);
        var request = new RegisterStudentRequest(
                "Amira", "amira@example.com", multiByteOverLimit, multiByteOverLimit, "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION);

        assertViolationPathsContain(request, "password", "confirmPassword");
    }

    @Test
    void displayNamesAreWellFormedSingleLines() {
        // Pasted with a name, invisible characters are left out instead of refused: the form could not show what is wrong.
        String pasted = "\u202AMei\u200B Ling\uFEFF\u202C";
        assertThat(new UpdateProfileRequest(pasted, null).displayName()).isEqualTo("Mei Ling");
        assertThat(new RegisterStudentRequest(pasted, "mei@example.com", "long-enough", "long-enough", null, true, com.example.aichinese.service.account.PrivacyLedger.VERSION).fullName())
                .isEqualTo("Mei Ling");
        assertThat(new AcceptAdminInviteRequest("token", pasted, "long-enough", "long-enough", null).fullName())
                .isEqualTo("Mei Ling");
        assertThat(new UpdateProfileRequest("Aisyah\tRahman", null).displayName()).isEqualTo("Aisyah Rahman");
        for (String name : List.of("A\u2028B", "A\u2029B", "A\uDC00B")) {
            assertViolationPathsContain(new RegisterStudentRequest(name, "a@example.com", "Strong1!", "Strong1!", "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION),
                    "fullName");
        }
        assertThat(VALIDATOR.validate(new RegisterStudentRequest("乐😀", "a@example.com", "Strong1!", "Strong1!", "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION)))
                .isEmpty();
    }

    @Test
    void variationSelectorsOnlyMakeSenseInANonemptyName() {
        String glyph = "葛\uDB40\uDD00";
        assertThat(new UpdateProfileRequest(glyph, null).displayName()).isEqualTo(glyph);
        for (String name : List.of(" \uFE0F ", "\u200B\uDB40\uDD00", "\u034F\u3164")) {
            assertThat(messages(new RegisterStudentRequest(name, "a@b.com", "Strong1!", "Strong1!", "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION), "fullName"))
                    .containsExactly("Full name is required");
            assertThat(messages(new AcceptAdminInviteRequest("tok", name, "Strong1!", "Strong1!", "en"), "fullName"))
                    .containsExactly("Full name is required");
            assertThat(messages(new UpdateProfileRequest(name, null), "displayName"))
                    .containsExactly("Display name is required.");
        }
    }

    @Test
    void namesSayWhyTheyAreRefused() {
        assertThat(messages(new RegisterStudentRequest("   ", "a@b.com", "Strong1!", "Strong1!", "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION), "fullName"))
                .containsExactly("Full name is required");
        assertThat(messages(new AcceptAdminInviteRequest("tok", "", "Strong1!", "Strong1!", "en"), "fullName"))
                .containsExactly("Full name is required");
        assertThat(messages(new UpdateProfileRequest("Alice\u0007", null), "displayName"))
                .containsExactly("Display name contains unsupported control characters.");
        for (String blank : List.of("   ", "\u00A0\uFEFF")) {
            assertThat(messages(new UpdateProfileRequest(blank, null), "displayName"))
                    .containsExactly("Display name is required.");
        }
    }

    @Test
    void passwordEncodingMustPreserveEveryCharacter() {
        String email = "amira@example.com";
        assertViolationPathsContain(new LoginRequest(email, "Password1\uD800", true), "password");
        assertViolationPathsContain(new LoginRequest(email, "\uDC00Password1", true), "password");
        assertThat(VALIDATOR.validate(new LoginRequest(email, "😀".repeat(18), true))).isEmpty();
        assertViolationPathsContain(new LoginRequest(email, "😀".repeat(18) + "x", true), "password");
    }

    @Test
    void bestAfterUnitIsOptionalAndOneToTwelve() {
        assertThat(VALIDATOR.validate(new ClassRequests.ClassDetails("Class", null, null, null))).isEmpty();
        assertThat(VALIDATOR.validate(new ClassRequests.ClassDetails("Class", null, null, 12))).isEmpty();
        assertViolationPathsContain(new ClassRequests.ClassDetails("Class", null, null, 0), "bestAfterUnit");
        assertViolationPathsContain(new ClassRequests.ClassDetails("Class", null, null, 13), "bestAfterUnit");
    }

    /** Saved receipts hold a hash of the request: a retry sent before the field existed must still match its own. */
    @Test
    void audioFailedIsLeftOutOfAnAnswerThatDoesNotSayIt() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        assertThat(mapper.writeValueAsString(new LevelCheckNextRequest.Answer(1L, 2L, false)))
                .isEqualTo("{\"questionId\":1,\"optionId\":2}");
        assertThat(mapper.writeValueAsString(new LevelCheckNextRequest.Answer(1L, null, true))).contains("\"audioFailed\":true");
    }

    @Test
    void aiRequestIdsMustBePositive() {
        AiChatRequest chatRequest = new AiChatRequest("你好", "en", -1L);
        CreateAiResponseReportRequest reportRequest = new CreateAiResponseReportRequest(
                0L,
                -3L,
                -7L,
                "CHAT_TUTOR",
                "INCORRECT_CONTENT",
                null,
                null,
                "Response snapshot");

        assertViolationPathsContain(chatRequest, "sessionId");
        assertViolationPathsContain(reportRequest, "chatMessageId", "practiceCheckId", "learningPlanId");
    }

    @Test
    void aiQuizGeneratorRejectsNonPositiveQuestionCountAndAllowsNullDefault() {
        assertThat(VALIDATOR.validate(new AiQuizGeneratorRequest("Tones", null, null))).isEmpty();
        assertThat(VALIDATOR.validate(new AiQuizGeneratorRequest("Tones", 1, null))).isEmpty();
        assertViolationPathsContain(new AiQuizGeneratorRequest("Tones", 0, null), "numberOfQuestions");
        assertViolationPathsContain(new AiQuizGeneratorRequest("Tones", -5, null), "numberOfQuestions");
    }

    @Test
    void levelCheckQuestionRequestStripsUnicodeSpacesAndCopiesOptionsImmutably() {
        List<LevelCheckQuestionDto.Option> mutableOptions = new ArrayList<>(List.of(
                new LevelCheckQuestionDto.Option(ideographicWrapped("Hello"), true, ideographicWrapped("Greeting")),
                new LevelCheckQuestionDto.Option("Goodbye", false, IDEOGRAPHIC_SPACE)));
        LevelCheckQuestionDto.Request blankPrompt = new LevelCheckQuestionDto.Request(
                IDEOGRAPHIC_SPACE, IDEOGRAPHIC_SPACE, IDEOGRAPHIC_SPACE, IDEOGRAPHIC_SPACE,
                LevelCheckSkill.VOCABULARY, LevelCheckDifficulty.EASY, LevelCheckLevel.BEGINNER_1,
                PublishStatus.DRAFT, mutableOptions);
        mutableOptions.clear();

        assertViolationPathsContain(blankPrompt, "prompt");
        assertThat(blankPrompt.hanzi()).isNull();
        assertThat(blankPrompt.pinyin()).isNull();
        assertThat(blankPrompt.audioText()).isNull();
        assertThat(blankPrompt.options()).hasSize(2);
        assertThat(blankPrompt.options().get(0).text()).isEqualTo("Hello");
        assertThat(blankPrompt.options().get(0).explanation()).isEqualTo("Greeting");
        assertThat(blankPrompt.options().get(1).explanation()).isNull();
        assertThatThrownBy(() -> blankPrompt.options().add(null))
                .isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void quizAnswerRequestsBoundTheirFields() {
        QuizSubmissionAnswerRequest answerRequest = new QuizSubmissionAnswerRequest(0L, null, "A".repeat(2001));

        assertViolationPathsContain(answerRequest, "questionId", "answerText");
    }

    @Test
    void quizAggregateRequestsRejectUnboundedNestedCollections() {
        List<QuizOptionRequest> options = IntStream.rangeClosed(1, TOO_MANY_OPTIONS)
                .mapToObj(index -> new QuizOptionRequest("Option " + index, index == 1, null))
                .toList();

        List<ClassRequests.ChosenPair> pairs = IntStream.rangeClosed(1, 51)
                .mapToObj(index -> new ClassRequests.ChosenPair((long) index, "meaning " + index))
                .toList();
        ClassRequests.MatchingAnswer matchingAnswer = new ClassRequests.MatchingAnswer(pairs);

        assertViolationPathsContain(matchingAnswer, "pairs");
        assertViolationPathsContain(questionWithOptions(options), "options");
    }

    @Test
    void classAndQuizRequestsTrimFormTextAndClearBlankDescriptions() {
        var details = new ClassRequests.ClassDetails(ideographicWrapped("Class title"), IDEOGRAPHIC_SPACE, 1L, null);
        assertThat(details.title()).isEqualTo("Class title");
        assertThat(details.description()).isNull();

        var phrase = new ClassRequests.KeyPhrase(
                ideographicWrapped("你好"), ideographicWrapped("nǐ hǎo"), ideographicWrapped("hello"));
        assertThat(phrase.chinese()).isEqualTo("你好");
        assertThat(phrase.pinyin()).isEqualTo("nǐ hǎo");
        assertThat(phrase.meaning()).isEqualTo("hello");

        assertThat(new QuizOptionRequest(ideographicWrapped("Option A"), true, null).optionText()).isEqualTo("Option A");
        assertThat(new QuizSubmissionAnswerRequest(1L, null, ideographicWrapped("Answer A")).answerText())
                .isEqualTo("Answer A");
    }

    @Test
    void chatAndConversationRequestsTrimMessagesAndLanguagePreferences() {
        var chat = new AiChatRequest(ideographicWrapped("你好"), ideographicWrapped("zh"), null);
        assertThat(chat.message()).isEqualTo("你好");
        assertThat(chat.languagePreference()).isEqualTo("zh");

        var reply = new XiaomeiReplyRequest(
                XiaomeiScenario.CAFE,
                List.of(new XiaomeiTurnRequest(XiaomeiTurnRequest.Speaker.XIAOMEI, ideographicWrapped("你好！"))),
                ideographicWrapped("我要一杯咖啡"), ideographicWrapped("en"));
        assertThat(reply.message()).isEqualTo("我要一杯咖啡");
        assertThat(reply.turns().getFirst().text()).isEqualTo("你好！");
        assertThat(reply.languagePreference()).isEqualTo("en");
    }

    @Test
    void aiReportAndReviewRequestsTrimCategoriesAndFreeText() {
        var report = new CreateAiResponseReportRequest(null, null, null,
                ideographicWrapped("CHAT_TUTOR"), ideographicWrapped("OTHER"),
                ideographicWrapped("Description"), ideographicWrapped("Prompt"), ideographicWrapped("Response"));
        assertThat(report.featureKey()).isEqualTo("CHAT_TUTOR");
        assertThat(report.reasonCategory()).isEqualTo("OTHER");
        assertThat(report.description()).isEqualTo("Description");
        assertThat(report.promptSnapshot()).isEqualTo("Prompt");
        assertThat(report.aiResponseSnapshot()).isEqualTo("Response");

        var review = new ReviewAiResponseReportRequest(ideographicWrapped("RESOLVED"), ideographicWrapped("Handled"));
        assertThat(review.status()).isEqualTo("RESOLVED");
        assertThat(review.reviewerNote()).isEqualTo("Handled");
    }

    @Test
    void generatorsTrimTopicsLevelsAndLanguagePreferences() {
        var story = new AiStoryGeneratorRequest(ideographicWrapped("food"), ideographicWrapped("en"));
        assertThat(story.topic()).isEqualTo("food");
        assertThat(story.languagePreference()).isEqualTo("en");

        var quiz = new AiQuizGeneratorRequest(ideographicWrapped("tones"), 3, " en ");
        assertThat(quiz.topic()).isEqualTo("tones");
        assertThat(quiz.languagePreference()).isEqualTo("en");

        var draft = new QuizDraftRequest(1L, ideographicWrapped("greetings"), ideographicWrapped("beginner"), 2, " en ");
        assertThat(draft.topic()).isEqualTo("greetings");
        assertThat(draft.level()).isEqualTo("beginner");
        assertThat(draft.languagePreference()).isEqualTo("en");
    }

    @Test
    void conversationRequestsKeepAnImmutableCopyOfEarlierTurns() {
        List<XiaomeiTurnRequest> turns = new ArrayList<>(List.of(
                new XiaomeiTurnRequest(XiaomeiTurnRequest.Speaker.XIAOMEI, ideographicWrapped("你好！"))));
        XiaomeiConversationRequest conversationRequest = new XiaomeiConversationRequest(
                XiaomeiScenario.MEET_XIAOMEI, turns, " en ");
        turns.add(new XiaomeiTurnRequest(XiaomeiTurnRequest.Speaker.STUDENT, "后来的"));

        assertThat(conversationRequest.turns()).hasSize(1);
        assertThat(conversationRequest.turns().get(0).text()).isEqualTo("你好！");
        assertThat(conversationRequest.languagePreference()).isEqualTo("en");
        assertThatThrownBy(() -> conversationRequest.turns().add(null))
                .isInstanceOf(UnsupportedOperationException.class);
        assertThat(new XiaomeiConversationRequest(XiaomeiScenario.MEET_XIAOMEI, null, null).turns()).isEmpty();
    }

    @Test
    void aggregateRequestsRejectNullNestedElementsThroughBeanValidation() {
        assertViolationPathStartsWith(new HintPolicyDto.UpdateRequest(singletonList(null)), "levels");
        assertViolationPathsContain(new ClassRequests.MatchingAnswer(null), "pairs");
        assertViolationPathStartsWith(new ClassRequests.MatchingAnswer(singletonList(null)), "pairs");
        assertViolationPathStartsWith(questionWithOptions(singletonList(null)), "options");
        assertViolationPathStartsWith(new LevelCheckNextRequest(null, singletonList(null), null), "answers");
        assertViolationPathStartsWith(new PracticeCompleteRequest(singletonList(null), null), "answers");
        assertViolationPathStartsWith(
                new XiaomeiConversationRequest(XiaomeiScenario.CAFE, singletonList(null), "en"), "turns");
    }

    @Test
    void freeTextRequestsStripInvisibleControlsAndNormalizeLineBreaks() {
        assertThat(new AdminAiSettingsUpdateRequest(ideographicWrapped("AI can make mistakes"), true, true).aiNoticeText())
                .isEqualTo("AI can make mistakes");
        assertViolationPathsContain(new AdminAiSettingsUpdateRequest("\u200B\u202E", true, true), "aiNoticeText");
        assertThat(new AdminAiSettingsUpdateRequest("Line 1\r\nLine 2\u200B", true, true).aiNoticeText())
                .isEqualTo("Line 1\nLine 2");

        assertViolationPathsContain(new AdminDeactivationRequest("\u0007\u202E"), "reason");
        assertThat(new AdminReactivationRequest("\u200B\u0000").reason()).isNull();

        CreateSupportRequest normalizedSupport = new CreateSupportRequest(
                SupportTopic.ACCOUNT, "  Login\r\nissue\u200B  ", "First\r\nSecond\u200B", null);
        assertThat(normalizedSupport.subject()).isEqualTo("Login issue");
        assertThat(normalizedSupport.message()).isEqualTo("First\nSecond");
        assertViolationPathsContain(
                new CreateSupportRequest(SupportTopic.ACCOUNT, "\u0000\u200B", "\u202E", null), "subject", "message");

        assertThat(new AiChatRequest("Line 1\r\nLine 2\u200B", "en", null).message()).isEqualTo("Line 1\nLine 2");
        assertViolationPathsContain(new AiChatRequest("\u200B\u202E", "en", null), "message");
    }

    @Test
    void answerRequestsStripInvisibleControlsAndTreatBlankAnswersAsSkips() {
        assertThat(new PracticeItemAnswerRequest(" item-1 ", ideographicWrapped("GOT_IT"), null, false).answer())
                .isEqualTo("GOT_IT");
        assertThat(new PracticeItemAnswerRequest("item-1", IDEOGRAPHIC_SPACE, null, false).answer()).isNull();
        assertThat(new PracticeItemAnswerRequest("item-1", "\u200B\u202E\u0007", null, false).answer()).isNull();
        assertThat(new PracticeItemAnswerRequest("item-1", " 你好\u200B ", null, false).answer()).isEqualTo("你好");
        assertThat(new QuestionAnswerRequest(1L, ideographicWrapped("你好"), null, false).answer()).isEqualTo("你好");
        assertThat(new QuestionAnswerRequest(1L, IDEOGRAPHIC_SPACE, null, false).answer()).isNull();
        assertThat(new QuestionAnswerRequest(1L, "\u200B\u202E\u0007", null, false).answer()).isNull();
        assertThat(new QuestionAnswerRequest(1L, " 你好\u202E ", null, false).answer()).isEqualTo("你好");

        assertThat(new QuizSubmissionAnswerRequest(1L, null, "\u200B\u202E\u0007").answerText()).isNull();
        assertThat(new QuizSubmissionAnswerRequest(1L, null, "\u3164\uFE0F").answerText()).isNull();
        assertThat(new QuizSubmissionAnswerRequest(1L, null, "葛\uDB40\uDD00").answerText()).isEqualTo("葛\uDB40\uDD00");
        assertThat(new QuizSubmissionAnswerRequest(1L, null, " 你好\u200B ").answerText()).isEqualTo("你好");
    }

    @Test
    void emailDtosRejectControlFormatEmbeddedSpacesAndLowercaseBeforeLengthChecks() {
        List<String> unsafeEmails = List.of(
                "alice\uD800@example.com",
                "alice\u200B@example.com",
                "alice\u202E@example.com",
                "alice\u0085@example.com",
                "alice\u00A0bob@example.com");
        for (String bad : unsafeEmails) {
            assertViolationPathsContain(new RegisterStudentRequest("Alice", bad, "Strong1!", "Strong1!", "en", true, com.example.aichinese.service.account.PrivacyLedger.VERSION), "email");
            assertViolationPathsContain(new EmailChangeRequest(bad, "Strong1!"), "newEmail");
            assertViolationPathsContain(new ForgotPasswordRequest(bad), "email");
            assertViolationPathsContain(new LoginRequest(bad, "Strong1!", true), "email");
            assertViolationPathsContain(new VisitorSupportRequest(bad, SupportTopic.ACCOUNT, "Help", "en", null), "email");
            assertViolationPathsContain(new AdminInviteRequest(bad), "email");
        }
        String expanding = "\u0130".repeat(32) + "@" + "a".repeat(113) + ".com";
        assertThat(expanding).hasSize(150);
        assertViolationPathsContain(new VisitorSupportRequest(expanding, SupportTopic.ACCOUNT, "Help", "en", null), "email");
        assertViolationPathsContain(new DeleteAccountRequest(expanding), "confirmEmail");
        assertThat(new LoginRequest("  Alice@Example.COM ", "Strong1!", true).email()).isEqualTo("alice@example.com");
        assertThat(new DeleteAccountRequest("\u00A0Alice@Example.COM\uFEFF").confirmEmail()).isEqualTo("alice@example.com");
    }

    private static QuizQuestionRequest questionWithOptions(List<QuizOptionRequest> options) {
        return new QuizQuestionRequest(MULTIPLE_CHOICE, QUESTION_PROMPT, null, 5, options,
                null, null, null, null, null, null);
    }

    private static List<String> messages(Object request, String property) {
        return VALIDATOR.validateProperty(request, property).stream().map(ConstraintViolation::getMessage).toList();
    }

    private static void assertViolationPathsContain(Object request, String... paths) {
        assertThat(VALIDATOR.validate(request))
                .extracting(violation -> violation.getPropertyPath().toString())
                .contains(paths);
    }

    private static void assertViolationPathStartsWith(Object request, String prefix) {
        assertThat(VALIDATOR.validate(request))
                .extracting(violation -> violation.getPropertyPath().toString())
                .anyMatch(path -> path.startsWith(prefix + "["));
    }

    private static String ideographicWrapped(String value) {
        return IDEOGRAPHIC_SPACE + value + IDEOGRAPHIC_SPACE;
    }
}
