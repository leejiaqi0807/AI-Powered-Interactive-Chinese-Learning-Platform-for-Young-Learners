package com.example.aichinese;

import static com.example.aichinese.support.ConfigFixtures.environment;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.domain.Pageable;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.config.seed.CourseLibrarySeeder;
import com.example.aichinese.config.seed.DataSeeder;
import com.example.aichinese.config.seed.DemoClock;
import com.example.aichinese.config.seed.DemoContentSeeder;
import com.example.aichinese.dto.content.LearningCategoryResponse;
import com.example.aichinese.entity.Badge;
import com.example.aichinese.entity.LearningCategory;
import com.example.aichinese.entity.Role;
import com.example.aichinese.entity.enums.QuizQuestionType;
import com.example.aichinese.entity.enums.RewardBadge;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.repository.BadgeRepository;
import com.example.aichinese.repository.CoursePackageRepository;
import com.example.aichinese.repository.LearningCategoryRepository;
import com.example.aichinese.repository.RoleRepository;
import com.example.aichinese.repository.StudentProfileRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.repository.UserRepository;
import com.example.aichinese.service.AuthService;
import com.example.aichinese.service.classes.LessonEditorService;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.persistence.EntityManager;
import jakarta.validation.Validator;

/**
 * Pins the {@code DataSeeder} contract when the bootstrap-admin env vars are blank: roles and reference data are still
 * seeded, but no default admin account is created, so no privileged account exists without explicit configuration.
 */
@SpringBootTest(properties = {"DEFAULT_ADMIN_EMAIL=", "DEFAULT_ADMIN_PASSWORD=",
        "spring.datasource.hikari.maximum-pool-size=1", "spring.datasource.hikari.minimum-idle=1",
        "spring.datasource.hikari.connection-timeout=3000"})
@ActiveProfiles("test")
class DataSeederTests {

    @Autowired
    private RoleRepository roleRepository;

    @Autowired
    private LearningCategoryRepository learningCategoryRepository;

    @Autowired
    private BadgeRepository badgeRepository;

    @Autowired
    private SystemSettingRepository systemSettingRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private Validator validator;

    @Test
    void shouldSeedEssentialReferenceDataWithoutDefaultAdmin() {
        // Learners and admins.
        assertThat(roleRepository.findAll()).extracting(Role::getName)
                .containsExactlyInAnyOrder(RoleName.STUDENT, RoleName.ADMIN);
        assertThat(learningCategoryRepository.findAllByOrderBySortOrderAscNameAsc())
                .extracting(LearningCategoryResponse::name)
                .containsExactly("Travel", "Work and career", "Study or exchange", "Daily life", "Personal interest");
        // SDD 5.5: the seeded catalogue is exactly the badges the reward service awards.
        assertThat(badgeRepository.findAll())
                .extracting(Badge::getName, Badge::getDescription)
                .containsExactlyInAnyOrderElementsOf(Arrays.stream(RewardBadge.values())
                        .map(reward -> tuple(reward.badgeName(), reward.description()))
                        .toList());
        assertThat(systemSettingRepository.count()).isGreaterThanOrEqualTo(3);
        assertThat(userRepository.count()).isZero();
    }

    @Test
    @Transactional
    void localLibraryInstallsCompleteLessonsOnce(@Autowired CoursePackageRepository courses,
            @Autowired EntityManager entities, @Autowired ObjectMapper mapper,
            @Autowired LessonEditorService editor) throws IOException {
        var library = new CourseLibrarySeeder(systemSettingRepository, courses, learningCategoryRepository, entities, mapper);
        library.run();
        entities.flush();
        entities.clear();

        var catalogue = courses.findCatalogue(null, Pageable.unpaged()).getContent();
        assertThat(catalogue).hasSize(7).allSatisfy(course -> {
            assertThat(course.lessonCount()).isEqualTo(4);
            assertThat(course.videoSeconds()).isPositive();
        });
        var lessons = entities.createQuery("select l.id from Lesson l", Long.class).getResultList();
        var answerPositions = new HashMap<Integer, Set<Integer>>();
        assertThat(lessons).hasSize(28).allSatisfy(id -> {
            var lesson = editor.editor(id);
            assertThat(lesson.checklist().missing()).as(lesson.title()).isEmpty();
            var questions = lesson.quiz().questions();
            assertThat(questions).hasSize(5);
            var gap = questions.getLast();
            assertThat(gap.type()).isEqualTo(QuizQuestionType.FILL_BLANK);
            assertThat(gap.options()).isEmpty();
            assertThat(gap.correctAnswerText()).isNotBlank();
            assertThat(gap.text()).startsWith("Complete this key phrase from the lesson. ")
                    .containsOnlyOnce("___").doesNotContain(gap.correctAnswerText());
            assertThat(questions.subList(0, 4)).as(lesson.title()).allSatisfy(question -> {
                assertThat(question.type().isOptionBased()).isTrue();
                assertThat(question.text()).doesNotContain(gap.correctAnswerText());
                var choices = question.options();
                assertThat(choices).hasSizeGreaterThanOrEqualTo(3)
                        .allSatisfy(option -> assertThat(option.text()).doesNotContain(gap.correctAnswerText()));
                assertThat(choices).filteredOn(option -> option.correct())
                        .extracting(option -> option.text()).containsExactly(question.correctAnswerText());
                int position = choices.stream().map(option -> option.text()).toList().indexOf(question.correctAnswerText());
                answerPositions.computeIfAbsent(question.number(), key -> new HashSet<>()).add(position);
            });
        });
        assertThat(answerPositions).hasSize(4)
                .allSatisfy((number, positions) -> assertThat(positions).as("Question %d", number)
                        .hasSizeGreaterThanOrEqualTo(3));

        library.run();
        assertThat(courses.findCatalogue(null, Pageable.unpaged()).getContent()).isEqualTo(catalogue);
    }

    /** Classes installed before the migration get the same words from it, a question an admin wrote does not. */
    @Test
    @Transactional
    void theMigrationWordsTheGapQuestionsAsTheSeederDoes(@Autowired CoursePackageRepository courses,
            @Autowired EntityManager entities, @Autowired ObjectMapper mapper) throws IOException {
        new CourseLibrarySeeder(systemSettingRepository, courses, learningCategoryRepository, entities, mapper).run();
        entities.flush();
        var texts = entities.createNativeQuery(
                "select question_text from quiz_questions where question_type = 'FILL_BLANK' order by id", String.class);
        var seeded = texts.getResultList();
        assertThat(seeded).hasSize(28);
        assertThat(entities.createNativeQuery("update quiz_questions set question_text = replace(question_text,"
                + " 'Complete this key phrase from the lesson. ', '') where question_type = 'FILL_BLANK'").executeUpdate())
                .isEqualTo(28);
        String own = "Type the missing Chinese characters. 我___茶。 (I drink tea.)";
        assertThat(entities.createNativeQuery("update quiz_questions set question_text = :own, correct_answer_text = '喝'"
                + " where question_type = 'FILL_BLANK' order by id limit 1").setParameter("own", own).executeUpdate()).isOne();

        String script = new ClassPathResource("db/migration/V16__lesson_phrase_questions.sql")
                .getContentAsString(StandardCharsets.UTF_8);
        String update = script.substring(script.indexOf("UPDATE"), script.lastIndexOf(';'));
        assertThat(entities.createNativeQuery(update).executeUpdate()).isEqualTo(27);
        assertThat(texts.getResultList().getFirst()).isEqualTo(own);
        assertThat(texts.getResultList().subList(1, 28)).isEqualTo(seeded.subList(1, 28));
    }

    @Test
    void rejectsMalformedOrUnsafeBootstrapAdminCredentialsBeforeCreatingAccount() {
        assertSeederFailure("admin@example.com", "", false, "configured together");
        assertSeederFailure("", "StrongBootstrap123!", false, "configured together");
        assertSeederFailure("not-an-email", "StrongBootstrap123!", false, "DEFAULT_ADMIN_EMAIL");
        assertSeederFailure("admin@deleted.invalid", "StrongBootstrap123!", false, "DEFAULT_ADMIN_EMAIL");
        assertSeederFailure("a".repeat(140) + "@example.com", "StrongBootstrap123!", false, "DEFAULT_ADMIN_EMAIL");
        assertSeederFailure("admin@example.com", "汉".repeat(25), false, "72 bytes");
        assertSeederFailure("admin@example.com", "Password1\uD800", false, "UTF-8");
        assertSeederFailure("admin@example.com", "\u00a0Admin123!\ufeff", true, "prod profile");
        assertSeederFailure("admin@example.com", "Admin123!", true, "prod profile");
        assertSeederFailure("admin@example.com", "Short1!", true, "prod profile");
        assertSeederFailure("admin@example.com", "replace-with-strong-password", true, "prod profile");
        assertSeederFailure("admin@example.com", "REPLACE_ADMIN_PASSWORD", true, "prod profile");
    }

    @Test
    void rejectsUnusableDemoCredentialsBeforeLookingUpAnyLearner() {
        UserRepository users = mock(UserRepository.class);
        RoleRepository roles = mock(RoleRepository.class);
        PasswordEncoder encoder = mock(PasswordEncoder.class);
        var demo = new DemoContentSeeder(users, roles, mock(StudentProfileRepository.class), encoder,
                mock(DemoClock.class), validator);
        for (String password : new String[]{"  ", "汉".repeat(25), "Password1\uD800"}) {
            ReflectionTestUtils.setField(demo, "studentPassword", password);
            assertThatThrownBy(demo::run)
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("DEMO_STUDENT_PASSWORD")
                    .hasMessageContaining("72 bytes");
        }
        verifyNoInteractions(users, roles, encoder);
    }

    private void assertSeederFailure(String email, String password, boolean prod, String expectedMessage) {
        RoleRepository roles = mock(RoleRepository.class);
        LearningCategoryRepository categories = mock(LearningCategoryRepository.class);
        BadgeRepository badges = mock(BadgeRepository.class);
        SystemSettingRepository settings = mock(SystemSettingRepository.class);
        UserRepository users = mock(UserRepository.class);
        AuthService auth = mock(AuthService.class);
        when(roles.findByName(any())).thenReturn(Optional.of(new Role()));
        when(categories.findByName(any())).thenReturn(Optional.of(new LearningCategory()));
        when(badges.findByName(any())).thenReturn(Optional.of(new Badge()));
        when(settings.existsBySettingKey(any())).thenReturn(true);

        DataSeeder seeder = new DataSeeder(roles, categories, badges, settings, users, auth,
                prod ? environment("prod") : environment(), validator);
        ReflectionTestUtils.setField(seeder, "defaultAdminEmail", email);
        ReflectionTestUtils.setField(seeder, "defaultAdminPassword", password);

        assertThatThrownBy(seeder::run)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(expectedMessage);
        verifyNoInteractions(users, auth);
    }
}
