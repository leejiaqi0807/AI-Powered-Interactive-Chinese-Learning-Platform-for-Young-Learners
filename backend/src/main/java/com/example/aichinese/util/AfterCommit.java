package com.example.aichinese.util;

import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Side effects tied to the outcome of the current transaction, including independent audit and notification writes. */
public final class AfterCommit {

    private AfterCommit() {
    }

    /** Runs {@code action} after the current transaction commits (never when it rolls back), or at once without one. */
    public static void run(Runnable action) {
        if (hasActiveSynchronizedTransaction()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    /** Independent writes that require a successful commit, such as notifications. */
    public static void runDatabaseWork(Runnable action) {
        schedule(new DatabaseWork(action, true));
    }

    /** Events outside the transaction, such as a sign-in lockout, need recording even after rollback. */
    public static void runDatabaseWorkAfterCompletion(Runnable action) {
        schedule(new DatabaseWork(action, false));
    }

    private static void schedule(DatabaseWork work) {
        if (hasActiveSynchronizedTransaction()) {
            TransactionSynchronizationManager.registerSynchronization(work);
        } else {
            work.action.run();
        }
    }

    /** The application transaction manager takes these actions to run after releasing the connection. */
    public static final class DatabaseWork implements TransactionSynchronization {

        private final boolean commitOnly;
        private Runnable action;

        private DatabaseWork(Runnable action, boolean commitOnly) {
            this.action = action;
            this.commitOnly = commitOnly;
        }

        /** Take at most once. Other transaction managers leave the work to the standard completion hook. */
        public Runnable take(int outcome) {
            Runnable task = action;
            action = null;
            return commitOnly && outcome != STATUS_COMMITTED ? null : task;
        }

        @Override
        public void afterCompletion(int status) {
            Runnable task = take(status);
            if (task != null) {
                task.run();
            }
        }
    }

    /** Runs {@code action} if the current transaction rolls back (no-op when no synchronized transaction is active). */
    public static void onRollback(Runnable action) {
        if (!hasActiveSynchronizedTransaction()) {
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) {
                    action.run();
                }
            }
        });
    }

    private static boolean hasActiveSynchronizedTransaction() {
        return TransactionSynchronizationManager.isActualTransactionActive()
                && TransactionSynchronizationManager.isSynchronizationActive();
    }
}
