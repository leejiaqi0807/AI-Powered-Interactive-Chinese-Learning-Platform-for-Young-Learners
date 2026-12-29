package com.example.aichinese.service;

import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import com.example.aichinese.repository.OperationReceiptRepository;
import com.example.aichinese.repository.RefreshTokenRepository;
import com.example.aichinese.util.ExceptionLogUtils;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Removes the records of ended sign-ins and of finished submissions, which would otherwise pile up until their account
 * is deleted. Each batch commits by itself and skips rows in use, so it holds nobody up, and a second server or a
 * restart in the middle does no harm.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ExpiredRecordCleanup {

    /**
     * A page repeats a submission under the same key only while it stays open. After this many days no open page still
     * waits for its answer, and the receipt has no other use.
     */
    static final int RECEIPT_DAYS = 30;
    static final int BATCH_SIZE = 500;

    private final RefreshTokenRepository refreshTokenRepository;
    private final OperationReceiptRepository receiptRepository;
    private final TransactionRunner transactions;

    /** Every hour while background jobs run (app.scheduling.enabled). */
    @Scheduled(fixedDelay = 60, initialDelay = 5, timeUnit = TimeUnit.MINUTES)
    public void run() {
        LocalDateTime now = LocalDateTime.now();
        remove("ended sign-in tokens", refreshTokenRepository, () -> refreshTokenRepository.lockEnded(now, BATCH_SIZE));
        remove("old operation receipts", receiptRepository, () -> receiptRepository.lockOlderThan(RECEIPT_DAYS, BATCH_SIZE));
    }

    /** One kind failing leaves the other to run; the next hour tries again. */
    private <I> void remove(String what, JpaRepository<?, I> repository, Supplier<List<I>> lockBatch) {
        try {
            int total = 0;
            int removed;
            do {
                removed = transactions.writeReadCommitted(() -> {
                    List<I> ids = lockBatch.get();
                    repository.deleteAllByIdInBatch(ids);
                    return ids.size();
                });
                total += removed;
            } while (removed == BATCH_SIZE);
            if (total > 0) {
                log.info("Removed {} {}.", total, what);
            }
        } catch (Exception exception) {
            log.warn("Removing {} failed: {}", what, ExceptionLogUtils.safeSummary(exception));
            ExceptionLogUtils.debugOrigin(log, exception);
        }
    }
}
