package com.example.aichinese.service.learn;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;
import java.util.function.Supplier;

import org.springframework.data.jpa.repository.JpaRepository;

import com.example.aichinese.dto.learn.PracticeItemDto;

/** Level-check options belong to a versioned question. Practice items also identify long-lived mistakes and hints. */
final class ChildRows {

    private ChildRows() {
    }

    /** Fills one row from the item at {@code position}. */
    @FunctionalInterface
    interface Writer<R, I> {

        void write(R row, int position, I item);
    }

    /**
     * Match each old item at most once, reserving exact matches before accepting wording or distractor changes.
     * The largest set has 30 items. A null slot needs a fresh key. Only deleted rows remain in the working copy.
     */
    static <R> List<R> alignPractice(List<R> remaining, List<PracticeItemDto> items, Function<R, PracticeItemDto> read) {
        List<R> aligned = new ArrayList<>(Collections.nCopies(items.size(), null));
        for (boolean exact : List.of(true, false)) {
            for (int i = 0; i < items.size(); i++) {
                if (aligned.get(i) != null) continue;
                PracticeItemDto next = items.get(i);
                for (int old = 0; old < remaining.size(); old++) {
                    PracticeItemDto previous = read.apply(remaining.get(old));
                    if (exact ? previous.equals(next) : sameExercise(previous, next)) {
                        aligned.set(i, remaining.remove(old));
                        break;
                    }
                }
            }
        }
        return aligned;
    }

    private static boolean sameExercise(PracticeItemDto a, PracticeItemDto b) {
        if (a.audioText() != null || b.audioText() != null) {
            return Objects.equals(a.audioText(), b.audioText()) && validAnswer(a) && validAnswer(b)
                    && a.options().get(a.correctIndex()).text().equals(b.options().get(b.correctIndex()).text());
        }
        return Objects.equals(a.hanzi(), b.hanzi()) && Objects.equals(a.meaning(), b.meaning());
    }

    private static boolean validAnswer(PracticeItemDto item) {
        return item.correctIndex() != null && item.correctIndex() >= 0 && item.correctIndex() < item.options().size();
    }

    static <R> void writePractice(List<R> existing, List<PracticeItemDto> items, Function<R, PracticeItemDto> read,
            Supplier<R> newRow, JpaRepository<R, Long> repository, Writer<R, PracticeItemDto> writer) {
        List<R> remaining = new ArrayList<>(existing);
        List<R> aligned = alignPractice(remaining, items, read);
        if (!remaining.isEmpty()) repository.deleteAll(remaining);
        for (int i = 0; i < items.size(); i++) {
            R old = aligned.get(i);
            R row = old == null ? newRow.get() : old;
            writer.write(row, i, items.get(i));
            if (old == null) repository.save(row);
        }
    }

    /** {@code existing} are the parent's managed rows in position order. */
    static <R, I> void writeByPosition(List<R> existing, List<I> items, Supplier<R> newRow,
            JpaRepository<R, Long> repository, Writer<R, I> writer) {
        if (existing.size() > items.size()) {
            repository.deleteAll(existing.subList(items.size(), existing.size()));
        }
        int retained = Math.min(existing.size(), items.size());
        for (int position = 0; position < retained; position++) {
            writer.write(existing.get(position), position, items.get(position));
        }
        for (int position = retained; position < items.size(); position++) {
            R row = newRow.get();
            writer.write(row, position, items.get(position));
            repository.save(row);
        }
    }
}
