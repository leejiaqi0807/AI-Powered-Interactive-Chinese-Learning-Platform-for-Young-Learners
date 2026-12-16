package com.example.aichinese.service;

import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.util.Arrays;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.ai.AiChatRequest;
import com.example.aichinese.dto.ai.AiChatResponse;
import com.example.aichinese.dto.ai.AiChatTurn;
import com.example.aichinese.dto.ai.AiQuizGeneratorRequest;
import com.example.aichinese.dto.ai.AiQuizGeneratorResponse;
import com.example.aichinese.dto.ai.AiStoryGeneratorRequest;
import com.example.aichinese.dto.ai.AiStoryGeneratorResponse;
import com.example.aichinese.dto.ai.QuizDraftRequest;
import com.example.aichinese.entity.AiChatMessage;
import com.example.aichinese.entity.AiChatSession;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.AiChatSenderRole;
import com.example.aichinese.entity.enums.AiFeatureKey;
import com.example.aichinese.entity.enums.AiRequestStatus;
import com.example.aichinese.entity.enums.EnumLookups;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.repository.AiChatMessageRepository;
import com.example.aichinese.repository.AiChatSessionRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.ai.AiExecutionResult;
import com.example.aichinese.service.ai.AiGateway;
import com.example.aichinese.service.ai.AiJson;
import com.example.aichinese.service.ai.AiPromptBuilder;
import com.example.aichinese.service.ai.AiProviderPrompt;
import com.example.aichinese.service.classes.LessonEditorService;
import com.example.aichinese.util.AiInputSanitizer;
import com.example.aichinese.util.LanguageCodes;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.PersonalDataRedactor;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * Ask SparkBot, Quick quiz and Story for learners, and quiz drafts for lesson authors.
 * Every generation goes through {@link AiGateway}. Reading and erasing saved chats work without a provider.
 *
 * <p>Data minimisation: no user name, e-mail address or id is ever placed in a prompt; student text is sanitised
 * here and redacted of direct identifiers ({@link PersonalDataRedactor}) before it is stored as chat history and
 * again in the prompt builder before it is sent.</p>
 */
@Service
@RequiredArgsConstructor
public class AiService {

    private static final int CHAT_HISTORY_LIMIT = 20;
    private static final int MAX_RETAINED_AI_CHAT_RESPONSE_CHARS = 4000;
    private static final int DEFAULT_STUDENT_QUIZ_QUESTIONS = 3;
    private static final int MAX_STUDENT_QUIZ_QUESTIONS = 5;
    private static final int MAX_DRAFT_OPTION_COUNT = 4;
    /** Questions read from an answer before the unusable ones are dropped and the rest cut to the number asked for. */
    private static final int MAX_QUESTIONS_READ = 10;
    private static final int STUDENT_STORY_QUESTIONS = 2;
    private static final int MIN_STORY_ITEMS = 4;
    private static final int MAX_STORY_ITEMS = 6;
    private static final String DEFAULT_LEVEL = "Beginner (HSK 1-2)";
    private static final String CHAT_SESSION_NOT_FOUND = "AI chat session was not found.";
    /** Caps of a quiz question's free text (question, answer, explanation) and of its pinyin and translation. */
    private static final int MAX_QUESTION_TEXT_LENGTH = 1000;
    private static final int MAX_QUESTION_GLOSS_LENGTH = 400;
    /**
     * The quiz editor's question types a draft may use: the editor refuses a listen-and-choose question
     * without a recording and a word-and-image one without a picture, and the AI can give neither.
     */
    private static final Set<QuizQuestionType> DRAFT_QUESTION_TYPES = Arrays.stream(QuizQuestionType.values())
            .filter(type -> !type.needsAudio() && !type.needsImage())
            .collect(Collectors.toCollection(() -> EnumSet.noneOf(QuizQuestionType.class)));

    private final CurrentAccount currentAccount;
    private final AiGateway gateway;
    private final AiChatSessionRepository aiChatSessionRepository;
    private final AiChatMessageRepository aiChatMessageRepository;
    private final LessonEditorService lessonEditorService;
    private final TransactionRunner transactions;

    public PageResponse<AiChatTurn> savedAnswers(SecurityUserDetails currentUser, int page, int size) {
        return transactions.readOnly(() -> PageResponse.from(PaginationUtils.readPage(
                PaginationUtils.pageRequest(page, Math.min(size, 10)),
                request -> aiChatMessageRepository.findHistory(currentUser.getUserId(), request))));
    }

    /** Serialize with completeChat and reports. A lost response can be retried but never erases a newer answer. */
    public void clearChats(SecurityUserDetails currentUser, Long latestAnswerId) {
        transactions.writeReadCommitted(() -> {
            Long userId = currentAccount.lock(currentUser).getId();
            var latest = aiChatMessageRepository.latestAnswerId(userId);
            if (latest.isEmpty()) {
                return;
            }
            if (!latest.get().equals(latestAnswerId)) {
                throw new ResponseStatusException(CONFLICT, "Chat history changed. Reopen it before clearing.");
            }
            aiChatMessageRepository.deleteBySessionUserId(userId);
            aiChatSessionRepository.deleteByUserId(userId);
        });
    }

    /** Validated inputs and prior turns for a single Ask SparkBot turn, ready for provider execution. */
    public record PreparedChat(
            User user,
            String language,
            String message,
            Long sessionId,
            List<AiProviderPrompt.AiMessage> history) {
        @Override
        public String toString() {
            return "PreparedChat[turns=" + history.size() + "]";
        }
    }

    /**
     * Validates the learner, message and optional session before opening an SSE stream so client errors (400/401/404)
     * return normal JSON HTTP error responses instead of HTTP 200 text/event-stream.
     */
    public PreparedChat prepareChat(SecurityUserDetails currentUser, AiChatRequest request) {
        User user = currentAccount.require(currentUser);
        String language = LanguageCodes.forRequest(request.languagePreference(), user.getPreferredLanguage());
        String message = PersonalDataRedactor.redact(AiInputSanitizer.requireLong(request.message(), "Message is required."));
        if (request.sessionId() == null) {
            return new PreparedChat(user, language, message, null, List.of());
        }
        AiChatSession session = aiChatSessionRepository.findByIdAndUserId(request.sessionId(), user.getId())
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, CHAT_SESSION_NOT_FOUND));
        return new PreparedChat(user, language, message, session.getId(), chatHistory(session));
    }

    /**
     * Calls the AI provider and atomically stores a completed Ask SparkBot turn (redacted). A blocked or failed
     * question is never persisted so it cannot leak back through future conversation history.
     */
    public AiChatResponse completeChat(SecurityUserDetails currentUser, PreparedChat prepared) {
        var result = gateway.execute(
                AiGateway.AiCall.text(prepared.user(), currentUser.getSessionId(), AiFeatureKey.CHAT_TUTOR,
                                prepared.language(), chatPrompt(prepared.message()))
                        .withHistory(prepared.history()));
        if (!result.succeeded()) {
            return new AiChatResponse(prepared.sessionId(), null, result.userMessage(), result.status());
        }

        String answerText = PersonalDataRedactor.sanitizeAndRedact(result.value(), MAX_RETAINED_AI_CHAT_RESPONSE_CHARS);
        requireOpenChatStream();
        // Keep a turn atomic and adjacent for history and reports; never hold a lock while waiting for the provider.
        return transactions.writeReadCommitted(() -> {
            User current = currentAccount.lock(currentUser);
            AiChatSession activeSession = prepared.sessionId() == null ? newChatSession(current)
                    : aiChatSessionRepository.findLockedByIdAndUserId(prepared.sessionId(), current.getId())
                            .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, CHAT_SESSION_NOT_FOUND));
            saveChatMessage(activeSession, AiChatSenderRole.USER, prepared.message());
            AiChatMessage answer = saveChatMessage(activeSession, AiChatSenderRole.ASSISTANT, answerText);
            // The worker may have been cancelled while waiting for a lock or saving either message.
            requireOpenChatStream();
            return new AiChatResponse(activeSession.getId(), answer.getId(), answerText, result.status());
        });
    }

    private static void requireOpenChatStream() {
        if (Thread.currentThread().isInterrupted()) {
            throw new IllegalStateException("The AI chat stream closed before the answer was stored.");
        }
    }

    private AiChatSession newChatSession(User user) {
        AiChatSession session = new AiChatSession();
        session.setUser(user);
        return aiChatSessionRepository.save(session);
    }

    private AiChatMessage saveChatMessage(AiChatSession session, AiChatSenderRole senderRole, String text) {
        AiChatMessage message = new AiChatMessage();
        message.setSession(session);
        message.setSenderRole(senderRole);
        message.setMessageText(text);
        return aiChatMessageRepository.save(message);
    }

    public AiQuizGeneratorResponse quizGenerator(SecurityUserDetails currentUser, AiQuizGeneratorRequest request) {
        return generateQuiz(currentAccount.require(currentUser), currentUser.getSessionId(),
                request.topic(), null, request.languagePreference(),
                clamp(request.numberOfQuestions(), DEFAULT_STUDENT_QUIZ_QUESTIONS, MAX_STUDENT_QUIZ_QUESTIONS), false);
    }

    /**
     * A quiz draft for the admin lesson editor, returned only (never saved as content): at most the places left in the
     * lesson's quiz (all of them unless the request asks for fewer; refused when the quiz is full).
     */
    public AiQuizGeneratorResponse quizDraft(SecurityUserDetails currentUser, QuizDraftRequest request) {
        User admin = currentAccount.require(currentUser);
        int openPlaces = lessonEditorService.openQuestionSlots(request.lessonId());
        return generateQuiz(admin, currentUser.getSessionId(),
                request.topic(), request.level(), request.languagePreference(),
                clamp(request.numberOfQuestions(), openPlaces, openPlaces), true);
    }

    private AiQuizGeneratorResponse generateQuiz(
            User user, String sessionId, String requestedTopic, String requestedLevel, String languagePreference,
            int questionCount, boolean draft) {
        String language = LanguageCodes.forRequest(languagePreference, user.getPreferredLanguage());
        String topic = AiInputSanitizer.requireShort(requestedTopic, "Topic is required.");
        String prompt = "Generate a short beginner Mandarin quiz in JSON for a young adult learner. Topic: " + topic
                + ". Level: " + level(requestedLevel)
                + ". Number of questions: " + questionCount
                + (draft
                        ? ". Mix these question types; questionType is exactly one of them: "
                                + String.join(", ", DRAFT_QUESTION_TYPES.stream().map(Enum::name).toList())
                                + ". FILL_BLANK and REARRANGE_SENTENCE have no options; TRUE_FALSE has exactly 2"
                                + " options; every other type has 2 to 4 options and correctAnswer is exactly one of"
                                + " the options. Usage mode: LESSON_QUIZ_DRAFT"
                        : ". Every question is multiple choice with exactly 3 options and correctAnswer is exactly one"
                                + " of the options; write questionText and explanation in the learner's language."
                                + " Usage mode: SELF_PRACTICE")
                + ". Language preference: " + language
                + ". Return keys: title, questions. Each question should include questionText, questionType, options,"
                + " correctAnswer, explanation, pinyin, translation.";
        var result = gateway.execute(AiGateway.AiCall.json(
                user, sessionId, draft ? AiFeatureKey.QUIZ_DRAFT : AiFeatureKey.QUIZ_GENERATOR, language, prompt,
                json -> {
                    var questions = quizQuestions(json, draft, questionCount);
                    if (draft ? questions.isEmpty() : questions.size() != questionCount) {
                        return null;
                    }
                    return new AiQuizGeneratorResponse(TextUtils.defaultIfBlank(AiJson.text(json, "title"), topic),
                            questions, AiRequestStatus.SUCCESS, null);
                }));
        return result.succeeded() ? result.value() : new AiQuizGeneratorResponse(
                titleUnlessBlocked(result, topic), List.of(), result.status(), result.userMessage());
    }

    /**
     * The questions the page can use (at most the number asked for), each with a question and a correct answer. A
     * learner answers multiple choice in the browser, so the answer must be among the options. A lesson quiz draft's
     * questions are added to the lesson quiz as they are: each has a type of the quiz editor that needs no recording or
     * picture (an unknown type is read as multiple choice, as the editor does), and an option-based one has the answer
     * among its options, so that the editor can save it.
     */
    private static List<AiQuizGeneratorResponse.Question> quizQuestions(
            Map<String, Object> json, boolean draft, int questionCount) {
        return AiJson.objects(json, "questions", MAX_QUESTIONS_READ, question -> {
                    QuizQuestionType type = draft
                            ? draftQuestionType(AiJson.text(question, "questionType"))
                            : QuizQuestionType.MULTIPLE_CHOICE;
                    boolean typedAnswer = draft && !type.isOptionBased();
                    String correctAnswer = AiJson.text(question, "correctAnswer");
                    return new AiQuizGeneratorResponse.Question(
                            TextUtils.safeTruncate(AiJson.text(question, "questionText"), MAX_QUESTION_TEXT_LENGTH),
                            type,
                            typedAnswer ? List.of() : AiJson.strings(question, "options"),
                            typedAnswer ? TextUtils.safeTruncate(correctAnswer, MAX_QUESTION_TEXT_LENGTH) : correctAnswer,
                            TextUtils.safeTruncate(AiJson.text(question, "explanation"), MAX_QUESTION_TEXT_LENGTH),
                            TextUtils.safeTruncate(AiJson.text(question, "pinyin"), MAX_QUESTION_GLOSS_LENGTH),
                            TextUtils.safeTruncate(AiJson.text(question, "translation"), MAX_QUESTION_GLOSS_LENGTH));
                })
                .stream()
                .filter(question -> question.questionText() != null && question.correctAnswer() != null)
                .filter(question -> draft
                        ? savableDraft(question)
                        : question.options().size() == 3 && answerAmongOptions(question.options(), question.correctAnswer()))
                .limit(questionCount)
                .toList();
    }

    /** The editor's question type the AI named; an unknown or missing one is multiple choice. */
    private static QuizQuestionType draftQuestionType(String value) {
        return EnumLookups.tryFrom(QuizQuestionType.class, value == null ? null : value.strip().replaceAll("[\\s-]+", "_"))
                .orElse(QuizQuestionType.MULTIPLE_CHOICE);
    }

    private static boolean savableDraft(AiQuizGeneratorResponse.Question question) {
        QuizQuestionType type = question.questionType();
        int maxOptions = type == QuizQuestionType.TRUE_FALSE ? 2 : MAX_DRAFT_OPTION_COUNT;
        return DRAFT_QUESTION_TYPES.contains(type)
                && (!type.isOptionBased()
                        || (question.options().size() <= maxOptions
                                && answerAmongOptions(question.options(), question.correctAnswer())));
    }

    /** The answer is one of at least two distinct labels, as shown in the quiz or story. */
    private static boolean answerAmongOptions(List<String> options, String answer) {
        return options.size() >= 2 && options.contains(answer) && TextUtils.hasDistinctOptionLabels(options);
    }

    public AiStoryGeneratorResponse storyGenerator(SecurityUserDetails currentUser, AiStoryGeneratorRequest request) {
        User user = currentAccount.require(currentUser);
        String language = LanguageCodes.forRequest(request.languagePreference(), user.getPreferredLanguage());
        String topic = AiInputSanitizer.requireShort(request.topic(), "Topic is required.");
        String prompt = "Write a short beginner Mandarin story in JSON about an everyday young-adult situation in"
                + " Malaysia. Topic: " + topic
                + ". Level: " + DEFAULT_LEVEL
                + ". Length: 4 to 6 short sentences"
                + ". Usage mode: SELF_PRACTICE"
                + ". Language preference: " + language
                + ". Return keys: title (in Chinese), titleTranslation (in "
                + AiPromptBuilder.translationLanguage(language) + "), lines (one object per sentence with keys"
                + " chinese, pinyin, translation (in " + AiPromptBuilder.translationLanguage(language) + ")),"
                + " vocabularyList (4 to 6 key words, each with keys chineseWord,"
                + " pinyin, englishMeaning, bahasaMelayuMeaning), comprehensionQuestions ("
                + "exactly " + STUDENT_STORY_QUESTIONS
                + ", each with keys question, options (3 short options) and answer (exactly one of the options),"
                + " written in the learner's language).";
        var result = gateway.execute(AiGateway.AiCall.json(
                user, currentUser.getSessionId(), AiFeatureKey.STORY_GENERATOR, language, prompt, AiService::readStory));
        return result.succeeded() ? result.value() : new AiStoryGeneratorResponse(
                titleUnlessBlocked(result, topic), null, List.of(), List.of(), List.of(), result.status(), result.userMessage());
    }

    private static AiStoryGeneratorResponse readStory(Map<String, Object> json) {
        String title = AiJson.text(json, "title");
        String translation = AiJson.text(json, "titleTranslation");
        var lines = AiJson.objects(json, "lines", MAX_STORY_ITEMS, AiJson::translatedLine);
        var words = AiJson.objects(json, "vocabularyList", MAX_STORY_ITEMS, word -> {
            String chinese = AiJson.text(word, "chineseWord");
            String pinyin = AiJson.text(word, "pinyin");
            String english = AiJson.text(word, "englishMeaning");
            String malay = AiJson.text(word, "bahasaMelayuMeaning");
            return chinese == null || pinyin == null || english == null || malay == null
                    ? null : new AiStoryGeneratorResponse.VocabularyItem(chinese, pinyin, english, malay);
        });
        var questions = storyQuestions(json);
        if (title == null || translation == null || lines.size() < MIN_STORY_ITEMS || words.size() < MIN_STORY_ITEMS
                || questions.size() != STUDENT_STORY_QUESTIONS) {
            return null;
        }
        return new AiStoryGeneratorResponse(title, translation, lines, words, questions, AiRequestStatus.SUCCESS, null);
    }

    private static List<AiStoryGeneratorResponse.ComprehensionQuestion> storyQuestions(Map<String, Object> json) {
        return AiJson.objects(json, "comprehensionQuestions", STUDENT_STORY_QUESTIONS, question -> {
            String text = AiJson.text(question, "question");
            List<String> options = AiJson.strings(question, "options");
            String answer = AiJson.text(question, "answer");
            return text != null && answer != null && options.size() == 3 && answerAmongOptions(options, answer)
                    ? new AiStoryGeneratorResponse.ComprehensionQuestion(text, options, answer) : null;
        });
    }

    private List<AiProviderPrompt.AiMessage> chatHistory(AiChatSession session) {
        return aiChatMessageRepository.findBySessionIdOrderByIdDesc(session.getId(), PageRequest.of(0, CHAT_HISTORY_LIMIT))
                .reversed().stream()
                .map(message -> new AiProviderPrompt.AiMessage(
                        message.getSenderRole() == AiChatSenderRole.USER ? "user" : "assistant",
                        TextUtils.defaultIfBlank(PersonalDataRedactor.sanitizeAndRedact(
                                message.getMessageText(), AiInputSanitizer.DEFAULT_LONG_INPUT_LIMIT), "")))
                .toList();
    }

    private static String chatPrompt(String message) {
        return "Learner message: \"" + message + "\"."
                + " Reply as a concise beginner Mandarin tutor in at most about 120 words."
                + " If the message asks about a word, give the word, its pinyin, its meaning and one short example."
                + " If it asks you to check a sentence, give the corrected sentence and at most two short reasons."
                + " If the message is not about learning Mandarin, politely decline and suggest a Mandarin-learning"
                + " question instead.";
    }

    /** The topic as the title of a failed quiz or story; never echoed back when the safety check blocked it. */
    private static String titleUnlessBlocked(AiExecutionResult<?> result, String topic) {
        return AiGateway.BLOCKED_INPUT_MESSAGE.equals(result.userMessage()) ? null : topic;
    }

    private static int clamp(Integer requested, int fallback, int max) {
        return requested == null ? fallback : Math.clamp(requested, 1, max);
    }

    private static String level(String value) {
        return TextUtils.defaultIfBlank(AiInputSanitizer.sanitizeShort(value), DEFAULT_LEVEL);
    }
}
