package com.example.aichinese.service;

import java.util.List;
import java.util.function.Supplier;

import org.springframework.data.jpa.repository.JpaRepository;

/** Child rows whose position belongs to a draft or a versioned parent. */
public final class OrderedRows {

    private OrderedRows() {
    }

    @FunctionalInterface
    public interface Writer<R, I> {
        void write(R row, int position, I item);
    }

    /**
     * Update managed rows in display order. Only a change in length needs inserts or deletes.
     * Never reuse a position when the row's own identity carries learner history.
     */
    public static <R, I> void writeByPosition(List<R> existing, List<I> items, Supplier<R> newRow,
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
