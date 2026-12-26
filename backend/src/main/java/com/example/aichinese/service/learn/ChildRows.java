package com.example.aichinese.service.learn;

import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.function.Supplier;

import org.springframework.data.jpa.repository.JpaRepository;

import com.example.aichinese.dto.learn.PracticeItemDto;
import com.example.aichinese.service.OrderedRows.Writer;

/** Practice item IDs identify long-lived mistakes and hints, including when the items move. */
final class ChildRows {

    private ChildRows() {
    }

    /**
     * Match each old item at most once, reserving exact matches before accepting wording or distractor changes.
     * The largest set has 30 items. A null slot needs a fresh key. Only deleted rows remain in the working copy.
     */
    static <R> List<R> alignPractice(List<R> remaining, List<PracticeItemDto> items, Function<R, PracticeItemDto> read) {
        var snapshots = new IdentityHashMap<R, PracticeItemDto>(remaining.size());
        remaining.forEach(row -> snapshots.put(row, read.apply(row)));

        List<R> aligned = new ArrayList<>(items.size());
        for (PracticeItemDto item : items) {
            aligned.add(takeFirst(remaining, row -> item.equals(snapshots.get(row))));
        }
        for (int i = 0; i < items.size(); i++) {
            if (aligned.get(i) == null) {
                PracticeItemDto item = items.get(i);
                aligned.set(i, takeFirst(remaining, row -> sameExercise(snapshots.get(row), item)));
            }
        }
        return aligned;
    }

    private static <R> R takeFirst(List<R> remaining, Predicate<R> matches) {
        for (int i = 0; i < remaining.size(); i++) {
            if (matches.test(remaining.get(i))) {
                return remaining.remove(i);
            }
        }
        return null;
    }

    /** Compared as answers are: a full stop or another split of the tiles makes no other exercise. */
    private static boolean sameExercise(PracticeItemDto a, PracticeItemDto b) {
        if (a.audioText() != null || b.audioText() != null) {
            return same(a.audioText(), b.audioText()) && hasRightOption(a) && hasRightOption(b)
                    && same(a.options().get(a.correctIndex()).text(), b.options().get(b.correctIndex()).text());
        }
        return same(a.hanzi(), b.hanzi()) && same(a.meaning(), b.meaning());
    }

    private static boolean same(String a, String b) {
        return LearnAnswers.normalize(a).equals(LearnAnswers.normalize(b));
    }

    /** One of the item's options is ticked as the right one. */
    static boolean hasRightOption(PracticeItemDto item) {
        return item.correctIndex() != null && item.correctIndex() >= 0 && item.correctIndex() < item.options().size();
    }

    static <R> void writePractice(List<R> existing, List<PracticeItemDto> items, Function<R, PracticeItemDto> read,
            Supplier<R> newRow, JpaRepository<R, Long> repository, Writer<R, PracticeItemDto> writer) {
        List<R> remaining = new ArrayList<>(existing);
        List<R> aligned = alignPractice(remaining, items, read);
        if (!remaining.isEmpty()) {
            repository.deleteAll(remaining);
        }
        for (int i = 0; i < items.size(); i++) {
            R old = aligned.get(i);
            R row = old == null ? newRow.get() : old;
            writer.write(row, i, items.get(i));
            if (old == null) {
                repository.save(row);
            }
        }
    }
}
