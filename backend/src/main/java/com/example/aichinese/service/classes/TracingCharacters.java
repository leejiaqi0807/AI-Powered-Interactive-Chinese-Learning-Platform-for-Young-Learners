package com.example.aichinese.service.classes;

import java.util.ArrayList;
import java.util.List;
import java.util.StringJoiner;

import com.example.aichinese.dto.classes.ClassRequests;
import com.example.aichinese.dto.classes.LessonResponses;
import com.example.aichinese.entity.TracingExercise;
import com.example.aichinese.util.TextUtils;

/**
 * The characters of a class tracing activity ("Trace 你 and 好"). They are stored on one tracing exercise: the
 * characters in {@code target_character}, and the pinyin and meaning of each character joined with {@code |} in
 * {@code pinyin} and {@code meaning}. A Practice set keeps one pinyin and meaning for the whole row (PracticeCatalog).
 */
public final class TracingCharacters {

    private static final String SEPARATOR = "|";

    private TracingCharacters() {
    }

    public static List<LessonResponses.TraceCharacter> read(TracingExercise exercise) {
        String target = exercise.getTargetCharacter() == null ? "" : exercise.getTargetCharacter();
        List<String> characters = target.codePoints()
                .filter(codePoint -> !TextUtils.isSpace(codePoint))
                .mapToObj(Character::toString)
                .toList();
        List<String> pinyin = split(exercise.getPinyin());
        List<String> meanings = split(exercise.getMeaning());
        List<LessonResponses.TraceCharacter> result = new ArrayList<>(characters.size());
        for (int index = 0; index < characters.size(); index++) {
            // Older rows may have their own slot for an invisible character. Preserve the following indexes.
            String character = characters.get(index);
            if (isSingleCharacter(character)) {
                result.add(new LessonResponses.TraceCharacter(character, at(pinyin, index), at(meanings, index)));
            }
        }
        return result;
    }

    public static void write(TracingExercise exercise, List<ClassRequests.TraceCharacter> characters) {
        StringBuilder target = new StringBuilder();
        StringJoiner pinyin = new StringJoiner(SEPARATOR);
        StringJoiner meanings = new StringJoiner(SEPARATOR);
        for (var row : characters) {
            target.append(row.character());
            pinyin.add(storedField(row.pinyin()));
            meanings.add(storedField(row.meaning()));
        }
        exercise.setTargetCharacter(target.toString());
        exercise.setPinyin(pinyin.toString());
        exercise.setMeaning(meanings.toString());
    }

    /** The characters as {@link #read} returns them after {@link #write}, without allocating an entity. */
    static List<LessonResponses.TraceCharacter> normalize(List<ClassRequests.TraceCharacter> characters) {
        return characters.stream()
                .map(character -> new LessonResponses.TraceCharacter(
                        character.character(),
                        TextUtils.trimToNull(storedField(character.pinyin())),
                        TextUtils.trimToNull(storedField(character.meaning()))))
                .toList();
    }

    /** Keep one slot per character even when a value is blank or contains the separator. */
    private static String storedField(String value) {
        return value == null ? "" : value.replace(SEPARATOR, "/");
    }

    /** True when the text is exactly one character (one code point), e.g. 好 or 𠀀. */
    public static boolean isSingleCharacter(String text) {
        return text != null && text.codePointCount(0, text.length()) == 1 && TextUtils.tracingCharacterCount(text) == 1;
    }

    private static List<String> split(String value) {
        if (value == null || value.isEmpty()) {
            return List.of();
        }
        return List.of(value.split("\\" + SEPARATOR, -1));
    }

    private static String at(List<String> values, int index) {
        return index < values.size() ? TextUtils.trimToNull(values.get(index)) : null;
    }
}
