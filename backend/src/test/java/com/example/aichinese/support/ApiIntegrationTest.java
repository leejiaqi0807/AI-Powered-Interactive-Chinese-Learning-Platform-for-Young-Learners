package com.example.aichinese.support;

import static com.example.aichinese.support.LearningApiTestClient.USER_PASSWORD;
import static com.example.aichinese.support.LearningApiTestClient.fromRemoteAddress;
import static com.example.aichinese.support.LearningApiTestClient.nextClientIp;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Predicate;

import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.domain.Example;
import org.springframework.data.domain.Pageable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.entity.AuditLog;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnLessonCompletion;
import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.LevelCheckOption;
import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.PointsTransaction;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.AuditLogRepository;
import com.example.aichinese.repository.LearnLessonRepository;
import com.example.aichinese.repository.LearnQuestionRepository;
import com.example.aichinese.repository.LevelCheckOptionRepository;
import com.example.aichinese.repository.NotificationRepository;
import com.example.aichinese.repository.FixtureStudentProfileRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.account.RefreshTokenService;
import com.example.aichinese.service.learn.PracticeCatalog;
import com.example.aichinese.service.learn.PracticeSetDirectory;
import com.example.aichinese.util.PaginationUtils;
import tools.jackson.databind.ObjectMapper;

/**
 * Shared setup of the MockMvc integration tests: the test profile with the seeded admin account of
 * {@link LearningApiTestClient}, a fresh {@link #api} client for every test, and the lookups several test classes
 * need (accounts, notifications, Learn lessons, practice sets, level-check options).
 */
@SpringBootTest(properties = {
        "DEFAULT_ADMIN_EMAIL=" + LearningApiTestClient.ADMIN_EMAIL,
        "DEFAULT_ADMIN_PASSWORD=" + LearningApiTestClient.ADMIN_PASSWORD
})
@AutoConfigureMockMvc
@ActiveProfiles("test")
public abstract class ApiIntegrationTest {

    @Autowired
    protected MockMvc mockMvc;

    @Autowired
    protected ObjectMapper objectMapper;

    @Autowired
    protected UserRepository userRepository;

    @Autowired
    protected FixtureStudentProfileRepository studentProfileRepository;

    @Autowired
    protected NotificationRepository notificationRepository;

    @Autowired
    protected LearnLessonRepository learnLessonRepository;

    @Autowired
    protected LearnQuestionRepository learnQuestionRepository;

    @Autowired
    protected LevelCheckOptionRepository levelCheckOptionRepository;

    @Autowired
    protected PracticeCatalog practiceCatalog;

    @Autowired
    protected PracticeSetDirectory practiceSets;

    @Autowired
    protected JdbcTemplate jdbc;

    @Autowired
    protected AuditLogRepository auditLogRepository;

    @Autowired
    protected RefreshTokenService refreshTokenService;

    protected LearningApiTestClient api;

    @BeforeEach
    void createApiClient() {
        api = new LearningApiTestClient(mockMvc, objectMapper);
    }

    /** The account registered with {@code email}. */
    protected User user(String email) {
        return userRepository.findByEmailWithRoles(email).orElseThrow();
    }

    /** The account registered with {@code email}, signed in on a new browser session, as a request principal. */
    protected SecurityUserDetails principalFor(String email) {
        return signedIn(user(email));
    }

    /** The account signed in on a new browser session, as a request principal ({@link TestPrincipals}). */
    protected SecurityUserDetails signedIn(User account) {
        return TestPrincipals.signedIn(refreshTokenService, account);
    }

    /** A newly registered student's profile and authenticated principal, for direct service/concurrency tests. */
    protected record Learner(StudentProfile profile, SecurityUserDetails principal) {
    }

    protected Learner registerLearner(String label) throws Exception {
        String email = LearningApiTestClient.uniqueEmail(label);
        api.registerStudentAccount(email);
        return new Learner(studentProfile(email), principalFor(email));
    }

    /**
     * Five failed sign-ins for {@code email} from a new address, which is returned: there even the right password is
     * refused for 15 minutes.
     */
    protected String lockOutDevice(String email) throws Exception {
        String clientIp = nextClientIp();
        for (int attempt = 0; attempt < 5; attempt++) {
            mockMvc.perform(api.loginRequest(email, "Not-this-one-1").with(fromRemoteAddress(clientIp)))
                    .andExpect(status().isUnauthorized());
        }
        mockMvc.perform(api.loginRequest(email, USER_PASSWORD).with(fromRemoteAddress(clientIp)))
                .andExpect(status().isTooManyRequests());
        return clientIp;
    }

    /** Give a test learner a second role until the enclosing try-with-resources block ends. */
    protected AutoCloseable temporaryAdminRole(long userId) {
        assertThat(jdbc.update("insert into user_roles (user_id, role_id) select ?, id from roles where name = 'ADMIN'",
                userId)).isOne();
        return () -> jdbc.update("delete from user_roles where user_id = ? and role_id = (select id from roles where name = 'ADMIN')",
                userId);
    }

    /** The learner profile of the account registered with {@code email}. */
    protected StudentProfile studentProfile(String email) {
        return studentProfileRepository.findByUserEmail(email).orElseThrow();
    }

    /** Every notification of the account registered with {@code email}, newest first. */
    protected List<Notification> notificationsOf(String email) {
        return notificationRepository.findByUserIdAndStatus(
                user(email).getId(), null, Pageable.unpaged(PaginationUtils.NEWEST_FIRST));
    }

    protected void markOnlyNotificationRead(String email) {
        assertThat(jdbc.update("update notifications set notification_status = 'READ', read_at = now(6) where user_id = ?",
                user(email).getId())).isOne();
    }

    protected List<AuditLog> auditEntriesAbout(String targetType, long targetId) {
        AuditLog probe = new AuditLog();
        probe.setTargetType(targetType);
        probe.setTargetId(targetId);
        return auditLogRepository.findAll(Example.of(probe), PaginationUtils.NEWEST_FIRST);
    }

    protected Optional<AuditLog> auditForRequest(String requestId, String action) {
        AuditLog probe = new AuditLog();
        probe.setRequestId(requestId);
        probe.setActionType(action);
        return auditLogRepository.findOne(Example.of(probe));
    }

    /** The internal id of the support request with this public reference number. */
    protected Long supportRequestId(int number) {
        return jdbc.queryForObject("select id from support_requests where request_number = ?", Long.class, number);
    }

    /** The Learn path lesson with this title. */
    protected LearnLesson learnLesson(String title) {
        return learnLessonRepository.findPathInOrder().stream()
                .filter(lesson -> lesson.getTitle().equals(title))
                .findFirst()
                .orElseThrow();
    }

    /** The right answer to every question of the lesson (read from the server's own answer key). */
    protected List<Map<String, Object>> rightAnswers(LearnLesson lesson) {
        return learnQuestionRepository.findByLessonIdOrderByPositionAscIdAsc(lesson.getId()).stream()
                .map(question -> Map.<String, Object>of("questionId", question.getId(), "answer", question.getAnswer()))
                .toList();
    }

    /** A lesson completed once without recording XP or badges. */
    protected static LearnLessonCompletion completion(StudentProfile student, LearnLesson lesson, LocalDateTime when) {
        LearnLessonCompletion completion = new LearnLessonCompletion();
        completion.setStudent(student);
        completion.setLesson(lesson);
        completion.setAttempts(1);
        completion.setFirstCompletedAt(when);
        completion.setLastCompletedAt(when);
        return completion;
    }

    /** One entry of the learner's XP ledger. Their total, streak and badges stay as they were. */
    protected static PointsTransaction award(StudentProfile student, LocalDateTime at, String source, long sourceId, int xp) {
        PointsTransaction points = new PointsTransaction();
        points.setStudent(student);
        points.setSourceType(source);
        points.setSourceId(sourceId);
        points.setPointsDelta(xp);
        points.setReason("Test award");
        points.setCreatedAt(at);
        return points;
    }

    protected List<Map<String, String>> gotItRatings(PracticeActivityContent set) {
        return practiceCatalog.content(set).items().stream()
                .map(card -> Map.of("itemKey", card.key(), "answer", "GOT_IT"))
                .toList();
    }

    protected static String wrongOption(PracticeCatalog.Item item) {
        var question = item.gradable();
        return question.options().stream()
                .map(ChoiceOptionDto::text)
                .filter(text -> !question.isCorrect(text))
                .findFirst()
                .orElseThrow();
    }

    /** The platform practice set of this type with this title, whatever its status. */
    protected PracticeActivityContent practiceSet(PracticeType type, String title) {
        return com.example.aichinese.support.FixtureSupport.sets(practiceSets, type, null).stream()
                .filter(candidate -> title.equals(candidate.getTitle()))
                .findFirst()
                .orElseThrow();
    }

    /** Take the published questions of these skills out of the level check until the try-with-resources block ends. */
    protected AutoCloseable hidePublishedQuestions(Set<LevelCheckSkill> skills) {
        return unpublish("level_check_questions", new NamedParameterJdbcTemplate(jdbc).queryForList(
                "select id from level_check_questions where publish_status = 'PUBLISHED' and skill in (:skills)",
                Map.of("skills", skills.stream().map(LevelCheckSkill::name).toList()), Long.class));
    }

    /** Take these published units off the Learn path until the enclosing try-with-resources block ends. */
    protected AutoCloseable hideLearnUnits(Predicate<LearnUnit> chosen) {
        return unpublish("learn_units", learnLessonRepository.findPathInOrder().stream()
                .map(LearnLesson::getUnit)
                .filter(unit -> unit.getPublishStatus() == PublishStatus.PUBLISHED && chosen.test(unit))
                .map(LearnUnit::getId)
                .distinct()
                .toList());
    }

    private AutoCloseable unpublish(String table, List<Long> ids) {
        assertThat(ids).isNotEmpty();

        var updates = new NamedParameterJdbcTemplate(jdbc);
        String sql = "update " + table + " set publish_status = :status where id in (:ids)";
        updates.update(sql, Map.of("status", "DRAFT", "ids", ids));
        return () -> updates.update(sql, Map.of("status", "PUBLISHED", "ids", ids));
    }

    /** The id of the right option of a level-check question. */
    protected Long rightLevelCheckOption(long questionId) {
        return levelCheckOptionRepository.findByQuestionIdOrderByPositionAscIdAsc(questionId).stream()
                .filter(LevelCheckOption::isCorrect)
                .findFirst()
                .orElseThrow()
                .getId();
    }

    /** One answer of a level check: the chosen option, or none ({@code null}: "I don't know"). */
    protected static Map<String, Object> levelCheckAnswer(long questionId, Long optionId) {
        Map<String, Object> answer = new HashMap<>();
        answer.put("questionId", questionId);
        answer.put("optionId", optionId);
        return answer;
    }

    /** {@link #knownToken} of the user's open e-mail change link. */
    protected String knownEmailChangeToken(long userId) {
        return knownToken("email_change_tokens", userId);
    }

    /** The raw link only exists in the e-mail: give the user's open link in this table a known token. */
    protected String knownToken(String table, long userId) {
        String rawToken = SecureTokens.newHexToken();
        assertThat(jdbc.update("update " + table + " set token_hash = ? where user_id = ? and used_at is null",
                SecureTokens.sha256Hex(rawToken), userId)).isOne();
        return rawToken;
    }

    protected void deletePracticeSet(PracticeType type, Long id) {
        switch (type) {
            case FLASHCARDS -> jdbc.update("delete from flashcard_items where flashcard_id = ?", id);
            case MATCHING -> jdbc.update("delete from matching_game_items where matching_game_id = ?", id);
            case DRAG_DROP -> jdbc.update("delete from drag_drop_items where drag_drop_activity_id = ?", id);
            case LISTENING, TYPING, TRACING -> { }
        }
        String table = switch (type) {
            case LISTENING -> "listening_exercises";
            case TYPING -> "typing_exercises";
            case TRACING -> "tracing_exercises";
            case FLASHCARDS -> "flashcards";
            case MATCHING -> "matching_games";
            case DRAG_DROP -> "drag_drop_activities";
        };
        jdbc.update("delete from " + table + " where id = ?", id);
        jdbc.update("delete from notifications where target_type = ? and target_id = ?", type.referenceType(), id);
        jdbc.update("delete from audit_logs where target_type = ? and target_id = ?", type.referenceType(), id);
    }
}
