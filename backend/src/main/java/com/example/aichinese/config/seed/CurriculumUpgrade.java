package com.example.aichinese.config.seed;

import static com.example.aichinese.entity.enums.LearnQuestionType.*;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.LinkedHashSet;
import java.util.Random;
import java.util.stream.Collectors;

import com.example.aichinese.config.seed.LessonSeed.Word;
import com.example.aichinese.dto.learn.ChoiceOptionDto;
import com.example.aichinese.entity.*;
import com.example.aichinese.entity.enums.*;
import com.example.aichinese.repository.LearningCategoryRepository;
import com.example.aichinese.repository.SystemSettingRepository;
import com.example.aichinese.service.learn.LearnAnswers;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.annotation.Order;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/** Install the additional path and scene library together. Existing foreign keys, progress and admin edits survive. */
@Component
@Profile("local & !demo & !test & !prod & !production")
@ConditionalOnProperty(name = "app.course-library.enabled", havingValue = "true")
@Order(3)
@RequiredArgsConstructor
public class CurriculumUpgrade implements CommandLineRunner {
    static final String KEY = "mandarin_curriculum_v2";
    private static final List<Integer> ORIGINAL = List.of(9, 12, 15, 20, 23, 26, 27, 28, 33, 38, 45, 52);
    private final EntityManager em;
    private final SystemSettingRepository settings;
    private final LearningCategoryRepository topics;
    private final ObjectMapper mapper;

    record Example(int number, String title, String zh, String pinyin, String meaning, String note,
                   String task, List<Integer> requires, List<String> tiles) {}
    record Unit(int position, int level, String title, String zh, List<Example> lessons) {}
    record Scene(String title, String video, List<Word> words, List<Word> trace, String task, List<Integer> needs) {}
    record Course(String title, String topic, int after, String summary, List<Scene> sections) {}

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void run(String... args) throws IOException {
        settings.lockForSeeding();
        if (settings.existsBySettingKey(KEY)) return;
        List<LearnUnit> old = em.createQuery("select u from LearnUnit u order by u.position", LearnUnit.class)
                .getResultList();
        if (old.size() != ORIGINAL.size()) throw new IllegalStateException("Unexpected path size before curriculum v2");
        for (int i = 0; i < old.size(); i++) {
            if (old.get(i).getPosition() != i+1 || old.get(i).getPathLevel() != LearnPathContent.units().get(i).level())
                throw new IllegalStateException("Unexpected unit order before curriculum v2");
        }
        List<Unit> units;
        List<Course> courses;
        try (var path = new ClassPathResource("courses/path-v2.json").getInputStream();
             var scenes = new ClassPathResource("courses/scenes-v2.json").getInputStream()) {
            units = mapper.readValue(path, new TypeReference<>() {});
            courses = mapper.readValue(scenes, new TypeReference<>() {});
        }
        var all = units.stream().flatMap(unit -> unit.lessons().stream()).toList();
        if (all.size()!=200 || courses.stream().mapToInt(c -> c.sections().size()).sum()!=118)
            throw new IllegalStateException("Incomplete curriculum");
        // Park positions first. Updating a unique column directly can collide with a still occupied position.
        for (LearnUnit unit : old) unit.setPosition(10000+unit.getPosition());
        em.flush();
        for (int i = 0; i < old.size(); i++) old.get(i).setPosition(ORIGINAL.get(i));
        for (var course : em.createQuery("select c from CoursePackage c where c.bestAfterUnit is not null",
                CoursePackage.class).getResultList()) {
            int before = course.getBestAfterUnit();
            if (before >= 1 && before <= ORIGINAL.size()) course.setBestAfterUnit(ORIGINAL.get(before-1));
        }
        em.flush();
        var byPosition = new java.util.HashMap<Integer, LearnUnit>();
        for (Unit spec : units) byPosition.put(spec.position(), addUnit(spec, all));
        for (int level = 1; level <= 4; level++) {
            LearnUnit host = old.get(switch (level) { case 1 -> 3; case 2 -> 7; case 3 -> 9; default -> 11; });
            var stops = em.createQuery("select l from LearnLesson l where l.unit = :unit", LearnLesson.class)
                    .setParameter("unit",host).getResultList();
            var gate = stops.stream().filter(row -> row.getLessonKind()==LearnLessonKind.CHECKPOINT)
                    .findFirst().orElseGet(() -> stop(host,stops.stream().mapToInt(LearnLesson::getPosition).max().orElse(0)+1,
                            "Level "+host.getPathLevel()+" checkpoint", LearnLessonKind.CHECKPOINT));
            int position = em.createQuery("select coalesce(max(q.position),0) from LearnQuestion q where q.lesson = :gate",
                    Integer.class).setParameter("gate",gate).getSingleResult();
            for (var unit : units) {
                if (unit.level()!=level) continue;
                int index = unit.position()%5;
                var item = unit.lessons().get(index);
                var kind = switch(unit.position()%3) {
                    case 1 -> LISTEN_CHOOSE;
                    case 2 -> item.tiles().size()>1 ? TRANSLATE_BUILD : HANZI;
                    default -> MEANING;
                };
                ask(gate,item,++position,kind,unit.lessons()).setSourceUnit(byPosition.get(unit.position()));
            }
        }
        for (Course spec : courses.reversed()) addCourse(spec);
        settings.save(SystemSetting.of(KEY, "installed"));
        em.flush();
    }

    private LearnUnit addUnit(Unit spec, List<Example> all) {
        LearnUnit unit = new LearnUnit();
        unit.setPosition(spec.position());
        unit.setPathLevel(spec.level());
        unit.setHskLevel(spec.level());
        unit.setTitle(spec.title());
        unit.setTitleZh(spec.zh());
        unit.setIconKey(switch (spec.level()) { case 1 -> "hand"; case 2 -> "classes"; case 3 -> "chat"; default -> "globe"; });
        unit.setPublishStatus(PublishStatus.PUBLISHED);
        unit.setGuidebookTips(spec.lessons().stream().map(Example::note).collect(Collectors.joining("\n")));
        em.persist(unit);
        int order = 0;
        for (Example item : spec.lessons()) {
            if (!String.join("",item.tiles()).equals(item.zh()) || item.requires().stream().anyMatch(id -> id>=item.number()))
                throw new IllegalStateException("Invalid sequence at " + item.title());
            LearnUnitPhrase phrase = new LearnUnitPhrase();
            phrase.setUnit(unit);
            phrase.setPosition(++order);
            phrase.setHanzi(item.zh());
            phrase.setPinyin(item.pinyin());
            phrase.setMeaning(item.meaning());
            em.persist(phrase);
            LearnLesson lesson = stop(unit, order, item.title(), LearnLessonKind.LESSON);
            List<Example> pool = new ArrayList<>(all.subList(Math.max(0,item.number()-6), Math.max(3,item.number())));
            ask(lesson,item,1,MEANING,pool);
            ask(lesson,item,2,HANZI,pool);
            ask(lesson,item,3,LISTEN_CHOOSE,pool);
            if (item.number()>5 && item.number()<=40) ask(lesson,item,4,PINYIN,pool);
            else if (item.tiles().size()>1) ask(lesson,item,4,TRANSLATE_BUILD,pool);
            else if(item.number()>1) ask(lesson,all.get(item.number()-2),4,MEANING,pool);
        }
        LearnLesson review = stop(unit,6, spec.title()+" · Review", LearnLessonKind.REVIEW);
        int i=0;
        for (Example item : spec.lessons()) {
            LearnQuestionType type = switch(i%4) {
                case 0 -> HANZI;
                case 1 -> LISTEN_CHOOSE;
                case 2 -> item.tiles().size()>1 ? TRANSLATE_BUILD : MEANING;
                default -> MEANING;
            };
            ask(review,item,++i,type,spec.lessons());
        }
        return unit;
    }

    private LearnLesson stop(LearnUnit unit, int position, String title, LearnLessonKind kind) {
        LearnLesson lesson = new LearnLesson();
        lesson.setUnit(unit);
        lesson.setPosition(position);
        lesson.setTitle(title);
        lesson.setLessonKind(kind);
        lesson.setMinutes(kind==LearnLessonKind.LESSON ? 4 : 6);
        lesson.setXpReward(kind==LearnLessonKind.LESSON ? 10 : 15);
        em.persist(lesson);
        return lesson;
    }

    private static String value(Example example, LearnQuestionType type) {
        return switch(type) {
            case MEANING -> example.meaning();
            case PINYIN -> example.pinyin();
            case TRANSLATE_BUILD, LISTEN_BUILD -> String.join(" ", example.tiles());
            default -> example.zh();
        };
    }

    private LearnQuestion ask(LearnLesson lesson, Example item, int index, LearnQuestionType type, List<Example> pool) {
        LearnQuestion q = new LearnQuestion();
        q.setLesson(lesson);
        q.setPosition(index);
        q.setQuestionKind(type);
        q.setHanzi(item.zh());
        q.setAudioText(item.zh());
        q.setPinyin(item.pinyin());
        q.setMeaning(item.meaning());
        q.setExplanation(item.note());
        String key = value(item,type);
        q.setAnswer(key);
        long seed = 3271L * item.number()+43L*index+lesson.getId();
        if (type.buildsFromTiles()) {
            q.setChoices(LearnAnswers.writeTiles(LearnAnswers.mixedTiles(item.tiles(), List.of(), seed)));
        } else {
            var choices = new LinkedHashSet<String>();
            choices.add(key);
            var examples = new ArrayList<>(pool);
            Collections.shuffle(examples,new Random(seed));
            for (Example other : examples) {
                if (choices.size()>=(item.number()<=3 ? 2 : 3)) break;
                choices.add(value(other,type));
            }
            var options = new ArrayList<>(choices.stream().map(text -> new ChoiceOptionDto(text,null)).toList());
            Collections.shuffle(options,new Random(seed*119));
            q.setChoices(LearnAnswers.writeOptions(options));
        }
        em.persist(q);
        return q;
    }

    private void addCourse(Course spec) {
        var course = new CoursePackage();
        course.setTitle(spec.title());
        course.setDescription(spec.summary());
        course.setCategory(topics.findByName(spec.topic()).orElseThrow());
        course.setBestAfterUnit(spec.after());
        course.setContentStatus(ContentStatus.PUBLISHED);
        em.persist(course);
        var section = new LearningModule();
        section.setTitle(spec.title());
        section.setCoursePackage(course);
        section.setSortOrder(1);
        em.persist(section);
        int order=0;
        for (Scene scene : spec.sections()) {
            var lesson = new Lesson();
            lesson.setTitle(scene.title());
            lesson.setContentStatus(ContentStatus.PUBLISHED);
            lesson.setModule(section);
            lesson.setUnitPosition(++order);
            em.persist(lesson);
            var seed = new LessonSeed(em, lesson, null);
            seed.video(scene.title(), "/assets/"+scene.video()+".mp4", 28);
            var words = scene.words();
            seed.phrases(words);
            seed.flashcards("Recall the exchange");
            seed.tracing(scene.trace());
            seed.matching("Match the expressions", words);
            var quiz = seed.quiz();
            var random = new Random(scene.video().hashCode());
            var first = words.getFirst();
            var reply = words.get(1);
            var term = words.get(2);
            var sound = words.get(3);
            var meanings = words.stream().map(Word::meaning).toList();
            var chinese = words.stream().map(Word::chinese).toList();
            choice(seed,quiz,1,"What does “"+term.chinese()+"” mean in this exchange?",term.meaning(),meanings,term,random);
            choice(seed,quiz,2,"Choose the pinyin for “"+sound.chinese()+"”.",sound.pinyin(),
                    words.stream().map(Word::pinyin).distinct().toList(),sound,random);
            choice(seed,quiz,3,"How did the first speaker express this? "+first.meaning(),
                    first.chinese(),chinese,first,random);
            choice(seed,quiz,4,"Respond to “"+first.chinese()+"” as the second speaker in the dialogue.",
                    reply.chinese(),chinese,reply,random);
            var gap = words.get(4);
            QuizQuestion question = new QuizQuestion();
            question.setQuestionType(QuizQuestionType.FILL_BLANK);
            question.setQuestionText("Type the Chinese word or expression from the word list for “"+gap.meaning()+"”.");
            question.setCorrectAnswerText(gap.chinese());
            question.setExplanation(gap.explanation());
            seed.question(quiz,5,question,List.of());
        }
    }

    private void choice(LessonSeed seed, Quiz quiz, int position, String prompt, String key, List<String> choices,
                        Word example, Random random) {
        var shuffled = new ArrayList<>(choices.stream().distinct().filter(value -> !value.equals(key)).toList());
        Collections.shuffle(shuffled,random);
        if (shuffled.size()>3) shuffled.subList(3,shuffled.size()).clear();
        shuffled.add(key);
        Collections.shuffle(shuffled,random);
        QuizQuestion question = new QuizQuestion();
        question.setQuestionType(QuizQuestionType.MULTIPLE_CHOICE);
        question.setQuestionText(prompt);
        question.setCorrectAnswerText(key);
        question.setExplanation(example.explanation());
        seed.question(quiz,position,question,shuffled);
    }
}
