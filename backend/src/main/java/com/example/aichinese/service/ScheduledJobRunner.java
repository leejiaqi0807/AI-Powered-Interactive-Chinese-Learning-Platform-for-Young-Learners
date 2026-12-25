package com.example.aichinese.service;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import java.util.function.IntSupplier;
import java.util.function.LongFunction;

import org.springframework.stereotype.Component;

import com.example.aichinese.repository.SystemSettingRepository;

import lombok.RequiredArgsConstructor;

/** Records one successful run of each scheduled job per platform date or week. */
@Component
@RequiredArgsConstructor
public class ScheduledJobRunner {

    private final SystemSettingRepository settingRepository;
    private final TransactionRunner transactions;

    /**
     * Runs {@code job} once for {@code period} (a platform day, or a week by its Monday), however many restarts and
     * servers try: the job runs in the transaction that claims the period in the system_settings row {@code key}, so a
     * failed job leaves the period unclaimed for the next try. Returns the job's count; 0 when the period was handled.
     */
    public int runOnce(String key, LocalDate period, Clock clock, IntSupplier job) {
        String day = period.toString();
        Optional<String> lastRun = settingRepository.findValueByKey(key);
        if (lastRun.isPresent() && lastRun.get().compareTo(day) >= 0) {
            return 0;
        }
        LocalDateTime serverNow = LocalDateTime.ofInstant(clock.instant(), ZoneId.systemDefault());
        // The recipient query must see preference changes committed while the queues were counted.
        return transactions.writeReadCommitted(() -> {
            if (lastRun.isEmpty()) {
                settingRepository.lockOrCreateEmpty(key, serverNow);
            }
            return settingRepository.advanceValue(key, day, serverNow) == 0 ? 0 : job.getAsInt();
        });
    }

    /** Null cursor means that the last page of the period was processed. */
    public record Batch(int delivered, Long nextCursor) {
    }

    /** Commit each page of notifications and its cursor together. A competing scheduler resumes under the same lock. */
    public int runBatches(String key, LocalDate period, Clock clock, LongFunction<Batch> dispatch) {
        String day = period.toString();
        if (completedOrSuperseded(settingRepository.findValueByKey(key).orElse(""), day)) {
            return 0;
        }
        int delivered = 0;
        LocalDateTime now = LocalDateTime.ofInstant(clock.instant(), ZoneId.systemDefault());
        while (true) {
            // After waiting for the learner locks, read the XP and review totals that actually committed.
            Batch batch = transactions.writeReadCommitted(() -> {
                settingRepository.lockOrCreateEmpty(key, now);
                var marker = settingRepository.findLockedBySettingKeyInOrderBySettingKeyAsc(List.of(key)).getFirst();
                String value = marker.getSettingValue();
                if (completedOrSuperseded(value, day)) {
                    return new Batch(0, null);
                }
                long after = value.startsWith(day + "/") ? Long.parseLong(value.substring(day.length() + 1)) : 0L;
                Batch page = dispatch.apply(after);
                if (page.nextCursor() != null && page.nextCursor() <= after) {
                    throw new IllegalStateException("Notification cursor did not advance");
                }
                marker.setSettingValue(page.nextCursor() == null ? day : day + "/" + page.nextCursor());
                return page;
            });
            if (batch == null) {
                throw new IllegalStateException("Missing notification batch result");
            }
            delivered += batch.delivered();
            if (batch.nextCursor() == null) {
                return delivered;
            }
        }
    }

    private static boolean completedOrSuperseded(String marker, String day) {
        return marker.compareTo(day) >= 0 && !marker.startsWith(day + "/");
    }
}
