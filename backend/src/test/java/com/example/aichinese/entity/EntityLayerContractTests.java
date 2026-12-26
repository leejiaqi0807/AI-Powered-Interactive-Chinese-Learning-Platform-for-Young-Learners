package com.example.aichinese.entity;

import static org.assertj.core.api.Assertions.assertThat;

import java.beans.PropertyDescriptor;
import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.springframework.beans.BeanUtils;

import com.example.aichinese.entity.base.BaseEntity;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.util.EnumLookups;

import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;

/**
 * Entities with generated identities share BaseEntity. Repository-managed counters and receipts use assigned keys.
 * Enum fields persist by name. Mapped properties expose the access their lifecycle requires.
 */
class EntityLayerContractTests {

    private static final Path MAIN_JAVA = Path.of("src", "main", "java");
    private static final Path ENTITY_SOURCE_ROOT =
            MAIN_JAVA.resolve(Path.of("com", "example", "aichinese", "entity"));
    private static final Path ENUM_SOURCE_ROOT = ENTITY_SOURCE_ROOT.resolve("enums");

    @Test
    void concreteEntitiesUseJpaAnnotationAndTheirExpectedBaseContract() throws Exception {
        List<Class<?>> entities = sourceClasses(ENTITY_SOURCE_ROOT);
        for (Class<?> entityClass : entities) {
            assertThat(entityClass.getAnnotation(Entity.class))
                    .as(entityClass.getName() + " must be a concrete JPA entity")
                    .isNotNull();
        }
        assertThat(entities.stream().filter(entityClass -> !BaseEntity.class.isAssignableFrom(entityClass)))
                .as("Assigned keys identify the support sequence, submission receipt, level-check run and AI feature settings")
                .containsExactlyInAnyOrder(SupportRequestNumber.class, OperationReceipt.class, LevelCheckRunCount.class,
                        AiFeatureConfig.class);
    }

    @Test
    void entitiesInheritIdentityAndExposeTheirMappedProperties() throws Exception {
        for (Class<?> entity : sourceClasses(ENTITY_SOURCE_ROOT)) {
            Class<?> identityOwner = BaseEntity.class.isAssignableFrom(entity) ? BaseEntity.class : Object.class;
            assertThat(List.of(entity.getMethod("equals", Object.class), entity.getMethod("hashCode"),
                            entity.getMethod("toString")))
                    .as("%s identity and diagnostics", entity.getSimpleName())
                    .allMatch(method -> method.getDeclaringClass() == identityOwner);

            for (Field field : instanceFields(entity)) {
                String name = field.getName();
                String label = entity.getSimpleName() + "." + name;
                PropertyDescriptor property = BeanUtils.getPropertyDescriptor(entity, name);
                assertThat(property).as(label).isNotNull();
                assertThat(property.getReadMethod()).as(label).isNotNull();
                assertThat(property.getPropertyType()).as(label).isEqualTo(field.getType());
                if (entity == LevelCheckRunCount.class
                        || (entity == OperationReceipt.class && Set.of("id", "actor", "requestHash").contains(name))) {
                    assertThat(property.getWriteMethod()).as(label + " is written by repository operations").isNull();
                } else {
                    assertThat(property.getWriteMethod()).as(label).isNotNull();
                }
            }
        }
    }

    /** Lists of enums are stored as text (LearningPlan), so every persisted enum is a field of its own. */
    @Test
    void persistedEnumFieldsAlwaysUseStringMapping() throws Exception {
        for (Class<?> entity : sourceClasses(ENTITY_SOURCE_ROOT)) {
            for (Field field : instanceFields(entity)) {
                if (!field.getType().isEnum()) continue;
                String label = entity.getSimpleName() + "." + field.getName();
                Enumerated enumerated = field.getAnnotation(Enumerated.class);
                assertThat(enumerated).as(label + " must explicitly use @Enumerated(EnumType.STRING)").isNotNull();
                assertThat(enumerated.value()).as(label + " must not persist enum ordinals").isEqualTo(EnumType.STRING);
            }
        }
    }

    /** The fields of the entity and of its mapped superclasses, such as PublishableContent.contentStatus. */
    private static List<Field> instanceFields(Class<?> entity) {
        List<Field> fields = new ArrayList<>();
        for (Class<?> type = entity; type != Object.class; type = type.getSuperclass()) {
            for (Field field : type.getDeclaredFields()) {
                if (!Modifier.isStatic(field.getModifiers()) && !field.isSynthetic()) {
                    fields.add(field);
                }
            }
        }
        return fields;
    }

    /** {@link EnumLookups#tryFrom} works uniformly across every enum, and {@link PracticeType#tryFrom} also accepts hyphens. */
    @Test
    void enumTryFromLookupsIgnoreCaseAndSurroundingWhitespace() throws Exception {
        List<Class<?>> enums = sourceClasses(ENUM_SOURCE_ROOT);
        assertThat(enums).isNotEmpty();
        for (Class<?> enumClass : enums) {
            Object[] constants = enumClass.getEnumConstants();
            assertThat(constants).as(enumClass.getSimpleName() + " must be an enum with at least one constant").isNotEmpty();
            for (Object value : constants) {
                Enum<?> constant = (Enum<?>) value;
                String name = constant.name();
                assertThat(name)
                        .as("%s.%s must be uppercase so EnumLookups.tryFrom can match it", enumClass.getSimpleName(), name)
                        .isEqualTo(name.toUpperCase(Locale.ROOT));
                String input = "\u00a0 " + name.toLowerCase(Locale.ROOT) + "\t\ufeff";
                assertThat(EnumLookups.tryFrom(constant.getDeclaringClass(), input).orElseThrow()).isSameAs(constant);
            }
        }

        assertThat(EnumLookups.tryFrom(PracticeType.class, null)).isEmpty();
        assertThat(EnumLookups.tryFrom(PracticeType.class, "  ")).isEmpty();
        assertThat(EnumLookups.tryFrom(PracticeType.class, "UNKNOWN_VALUE")).isEmpty();
        assertThat(EnumLookups.tryFrom(PracticeType.class, "  drag_drop  ")).contains(PracticeType.DRAG_DROP);

        assertThat(PracticeType.tryFrom(null)).isEmpty();
        assertThat(PracticeType.tryFrom("  ")).isEmpty();
        assertThat(PracticeType.tryFrom("UNKNOWN_VALUE")).isEmpty();
        assertThat(PracticeType.tryFrom("  drag-drop  ")).contains(PracticeType.DRAG_DROP);
    }

    private static List<Path> javaSources(Path directory) throws IOException {
        try (Stream<Path> files = Files.walk(directory)) {
            return files
                    .filter(Files::isRegularFile)
                    .filter(path -> path.getFileName().toString().endsWith(".java"))
                    .filter(path -> !directory.equals(ENTITY_SOURCE_ROOT)
                            || (!path.startsWith(ENTITY_SOURCE_ROOT.resolve("base"))
                                    && !path.startsWith(ENUM_SOURCE_ROOT)
                                    && !path.startsWith(ENTITY_SOURCE_ROOT.resolve("value"))))
                    .sorted()
                    .toList();
        }
    }

    private static List<Class<?>> sourceClasses(Path directory) throws IOException, ClassNotFoundException {
        List<Class<?>> classes = new ArrayList<>();
        for (Path source : javaSources(directory)) {
            String relative = MAIN_JAVA.relativize(source).toString().replace('\\', '.').replace('/', '.');
            classes.add(Class.forName(relative.substring(0, relative.length() - ".java".length())));
        }
        return classes;
    }
}
