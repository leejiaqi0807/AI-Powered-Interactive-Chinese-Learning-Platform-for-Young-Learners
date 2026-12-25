package com.example.aichinese.config.seed;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.CommandLineRunner;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.config.seed.LearnPathContent.LessonSpec;
import com.example.aichinese.config.seed.LearnPathContent.UnitSpec;
import com.example.aichinese.dto.learn.LevelCheckQuestionDto;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnQuestion;
import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.LearnUnitPhrase;
import com.example.aichinese.entity.LevelCheckOption;
import com.example.aichinese.entity.LevelCheckQuestion;
import com.example.aichinese.entity.base.PracticeActivityContent;
import com.example.aichinese.entity.enums.ContentStatus;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.LearnUnitRepository;
import com.example.aichinese.repository.LevelCheckQuestionRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.service.learn.PracticeCatalog;
import com.example.aichinese.service.learn.PracticeSetDirectory;

import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;

/**
 * Platform content every installation needs, in every profile (production included): the Learn path, the level
 * check question bank and the Practice library. The transaction locks the startup row before checking for missing
 * content. Each Practice type is checked separately to preserve the admins' changes.
 */
@Component
@Order(1)
@RequiredArgsConstructor
public class PlatformContentSeeder implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(PlatformContentSeeder.class);
    private static final String ADVANCED_CONTENT = "seed_hsk_3_4_v1";
    private static final int FIRST_ADVANCED_UNIT = 9;

    private final LearnUnitRepository unitRepository;
    private final LevelCheckQuestionRepository levelCheckQuestionRepository;
    private final PracticeCatalog practiceCatalog;
    private final PracticeSetDirectory practiceSetDirectory;
    private final EntityManager entityManager;
    private final SystemSettingRepository systemSettings;

    @Override
    @Transactional
    public void run(String... args) {
        systemSettings.lockForSeeding();
        boolean upgrading = !systemSettings.existsBySettingKey(ADVANCED_CONTENT);
        if (unitRepository.count() == 0) {
            seedLearnPath(1);
        } else if (upgrading) {
            extendLearnPath();
        }

        if (levelCheckQuestionRepository.count() == 0) {
            seedLevelCheck(EnumSet.allOf(LevelCheckLevel.class));
        } else if (upgrading) {
            var missing = EnumSet.of(LevelCheckLevel.ELEMENTARY, LevelCheckLevel.INTERMEDIATE);
            missing.removeIf(levelCheckQuestionRepository::existsByMandarinLevel);
            if (!missing.isEmpty()) {
                seedLevelCheck(missing);
            }
        }
        if (upgrading) {
            systemSettings.lockOrCreateEmpty(ADVANCED_CONTENT, LocalDateTime.now());
        }
        seedMissingPracticeSets();
    }

    private void extendLearnPath() {
        // Never replace a custom unit or attach a checkpoint to an incomplete group.
        boolean hasAdvancedContent = unitRepository.findAllByOrderByPositionAsc().stream()
                .anyMatch(unit -> unit.getPosition() >= FIRST_ADVANCED_UNIT || unit.getPathLevel() > 2);
        if (hasAdvancedContent) {
            log.warn("Kept custom advanced units. The built-in extension needs positions 9-12.");
            return;
        }
        seedLearnPath(FIRST_ADVANCED_UNIT);
    }

    private void seedLearnPath(int from) {
        List<UnitSpec> path = LearnPathContent.units();
        int questionCount = 0;
        Map<Integer, LearnUnit> units = new HashMap<>();
        for (UnitSpec spec : path) {
            if (spec.number() < from) continue;
            LearnUnit unit = new LearnUnit();
            unit.setPosition(spec.number());
            unit.setPathLevel(spec.level());
            unit.setTitle(spec.title());
            unit.setTitleZh(spec.titleZh());
            unit.setHskLevel(spec.hsk());
            unit.setIconKey(spec.icon());
            unit.setPublishStatus(spec.status());
            unit.setGuidebookTips(String.join("\n", spec.tips()));
            entityManager.persist(unit);
            units.put(spec.number(), unit);

            for (int index = 0; index < spec.phrases().size(); index++) {
                LearnPathContent.Phrase data = spec.phrases().get(index);
                LearnUnitPhrase phrase = new LearnUnitPhrase();
                phrase.setUnit(unit);
                phrase.setPosition(index + 1);
                phrase.setHanzi(data.hanzi());
                phrase.setPinyin(data.pinyin());
                phrase.setMeaning(data.meaning());
                entityManager.persist(phrase);
            }

            for (int index = 0; index < spec.lessons().size(); index++) {
                LessonSpec lessonSpec = spec.lessons().get(index);
                LearnLesson lesson = new LearnLesson();
                lesson.setUnit(unit);
                lesson.setPosition(index + 1);
                lesson.setTitle(lessonSpec.title());
                lesson.setLessonKind(lessonSpec.kind());
                lesson.setMinutes(lessonSpec.minutes());
                lesson.setXpReward(lessonSpec.xp());
                entityManager.persist(lesson);
                List<LearnQuestionGenerator.Question> generated = LearnQuestionGenerator.questionsFor(spec, lessonSpec, path);
                for (int position = 0; position < generated.size(); position++) {
                    LearnQuestionGenerator.Question item = generated.get(position);
                    LearnQuestion question = toEntity(lesson, position + 1, item);
                    question.setSourceUnit(units.get(item.sourceUnit()));
                    entityManager.persist(question);
                }
                questionCount += generated.size();
            }
        }
        log.info("Seeded the Learn path: {} units, {} questions.", units.size(), questionCount);
    }

    private static LearnQuestion toEntity(LearnLesson lesson, int position, LearnQuestionGenerator.Question generated) {
        LearnQuestion question = new LearnQuestion();
        question.setLesson(lesson);
        question.setPosition(position);
        question.setQuestionKind(generated.type());
        question.setHanzi(generated.hanzi());
        question.setPinyin(generated.pinyin());
        question.setMeaning(generated.meaning());
        question.setAudioText(generated.audioText());
        question.setChoices(generated.choices());
        question.setAnswer(generated.answer());
        question.setExplanation(generated.explanation());
        return question;
    }

    private void seedLevelCheck(EnumSet<LevelCheckLevel> bands) {
        int seeded = 0;
        List<LevelCheckQuestionDto.Request> questions = LevelCheckContent.questions();
        for (int index = 0; index < questions.size(); index++) {
            LevelCheckQuestionDto.Request data = questions.get(index);
            if (!bands.contains(data.level())) continue;
            seeded++;
            LevelCheckQuestion question = new LevelCheckQuestion();
            data.applyTo(question);
            entityManager.persist(question);
            // The content lists the right answer first; it moves through the places so it is not always first.
            List<LevelCheckQuestionDto.Option> ordered = new ArrayList<>(data.options());
            Collections.rotate(ordered, index % ordered.size());
            for (int position = 0; position < ordered.size(); position++) {
                LevelCheckOption option = new LevelCheckOption();
                ordered.get(position).applyTo(option, question, position);
                entityManager.persist(option);
            }
        }
        log.info("Seeded the level check: {} questions.", seeded);
    }

    private void seedMissingPracticeSets() {
        List<PracticeType> missingTypes = practiceSetDirectory.missingPlatformTypes();
        if (missingTypes.isEmpty()) {
            return;
        }
        int seeded = 0;
        for (PracticeSetContent.SetSpec spec : PracticeSetContent.sets()) {
            if (!missingTypes.contains(spec.type())) {
                continue;
            }
            PracticeActivityContent set = practiceCatalog.create(spec.type(), spec.request(), null);
            set.setContentStatus(ContentStatus.PUBLISHED);
            seeded++;
        }
        log.info("Seeded the Practice library: {} sets across {}.", seeded, missingTypes);
    }
}
